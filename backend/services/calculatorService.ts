import { RowDataPacket } from 'mysql2/promise';
import { query } from '../database/mysql.ts';
import { round2, round4 } from '../utils/helpers.ts';
import { requireEnum, requireNonNegativeNumber, requirePositiveNumber } from '../validators/common.ts';

export interface CalculatorInput {
  paper_size: 'A4' | 'A5' | 'A3' | 'Custom';
  gsm: string;
  paper_purchase_price: number;
  number_of_sheets: number;
  number_of_printed_sides?: number;
  duplex: boolean;
  a5_two_up_on_a4: boolean;
  color_mode: 'Color' | 'B&W';
  printer_profile_id?: number | null;
  ink_cost?: number; // per side or total depending on mode
  ink_is_per_side?: boolean;
  wastage_pct?: number;
  wastage_flat?: number;
  labour_cost?: number;
  electricity_cost?: number;
  electricity_is_per_sheet?: boolean;
  maintenance_cost?: number;
  maintenance_is_per_sheet?: boolean;
  packaging_cost?: number;
  delivery_cost?: number;
  outsourcing_cost?: number;
  target_margin_pct?: number;
  proposed_selling_price?: number | null;
}

export async function calculatePrintingCost(body: Record<string, unknown>) {
  const paperSize = requireEnum(body.paper_size, ['A4', 'A5', 'A3', 'Custom'] as const, 'Paper Size', 'A4');
  const gsm = String(body.gsm || '80 GSM').trim();
  const paperPricePerSheet = requireNonNegativeNumber(body.paper_purchase_price, 'Paper purchase price', 0);
  const requestedQty = requirePositiveNumber(body.number_of_sheets, 'Number of sheets / pages');
  const duplex = Boolean(body.duplex);
  const a5TwoUp = paperSize === 'A5' ? Boolean(body.a5_two_up_on_a4) : false;
  const colorMode = requireEnum(body.color_mode, ['Color', 'B&W'] as const, 'Color Mode', 'Color');

  let profile: RowDataPacket | null = null;
  if (body.printer_profile_id) {
    const rows = await query<RowDataPacket[]>(
      'SELECT * FROM printer_profiles WHERE id = ? LIMIT 1',
      [Number(body.printer_profile_id)]
    );
    profile = rows[0] || null;
  }

  // Physical A4 sheets needed when printing two A5 pages per A4 sheet
  const physicalSheets = a5TwoUp ? Math.ceil(requestedQty / 2) : requestedQty;

  // Printed sides calculation: if explicit number_of_printed_sides is supplied, honor it; otherwise derive from physicalSheets * (duplex ? 2 : 1)
  const explicitSides = body.number_of_printed_sides !== undefined && body.number_of_printed_sides !== '' && Number(body.number_of_printed_sides) > 0
    ? Number(body.number_of_printed_sides)
    : null;
  const printedSides = explicitSides ?? (duplex ? physicalSheets * 2 : physicalSheets);

  const paperCost = round2(physicalSheets * paperPricePerSheet);

  // Ink cost
  const defaultInkPerSide = profile
    ? colorMode === 'Color'
      ? Number(profile.ink_cost_per_color_side)
      : Number(profile.ink_cost_per_bw_side)
    : colorMode === 'Color'
      ? 1.5
      : 0.35;
  const inkInput = body.ink_cost !== undefined && body.ink_cost !== ''
    ? requireNonNegativeNumber(body.ink_cost, 'Ink cost')
    : defaultInkPerSide;
  const inkIsPerSide = body.ink_is_per_side !== false;
  const inkCost = round2(inkIsPerSide ? inkInput * printedSides : inkInput);

  // Wastage (percentage of paper+ink plus optional flat wastage)
  const wastagePct = body.wastage_pct !== undefined && body.wastage_pct !== ''
    ? requireNonNegativeNumber(body.wastage_pct, 'Wastage %')
    : Number(profile?.default_wastage_pct ?? 3);
  const wastageFlat = requireNonNegativeNumber(body.wastage_flat, 'Flat wastage cost', 0);
  const wastageCost = round2(((paperCost + inkCost) * wastagePct) / 100 + wastageFlat);

  // Labour
  const labourCost = round2(requireNonNegativeNumber(body.labour_cost, 'Labour cost', 0));

  // Electricity
  const elecPerSheetDefault = Number(profile?.electricity_cost_per_sheet ?? 0.15);
  const elecInput = body.electricity_cost !== undefined && body.electricity_cost !== ''
    ? requireNonNegativeNumber(body.electricity_cost, 'Electricity cost')
    : elecPerSheetDefault;
  const elecIsPerSheet = body.electricity_is_per_sheet !== false;
  const electricityCost = round2(elecIsPerSheet ? elecInput * physicalSheets : elecInput);

  // Machine maintenance
  const maintPerSheetDefault = Number(profile?.maintenance_cost_per_sheet ?? 0.25);
  const maintInput = body.maintenance_cost !== undefined && body.maintenance_cost !== ''
    ? requireNonNegativeNumber(body.maintenance_cost, 'Printer maintenance cost')
    : maintPerSheetDefault;
  const maintIsPerSheet = body.maintenance_is_per_sheet !== false;
  const maintenanceCost = round2(maintIsPerSheet ? maintInput * physicalSheets : maintInput);

  const packagingCost = round2(requireNonNegativeNumber(body.packaging_cost, 'Packaging cost', 0));
  const deliveryCost = round2(requireNonNegativeNumber(body.delivery_cost, 'Delivery cost', 0));
  const outsourcingCost = round2(requireNonNegativeNumber(body.outsourcing_cost, 'Outsourcing cost', 0));

  const totalProductionCost = round2(
    paperCost +
      inkCost +
      wastageCost +
      labourCost +
      electricityCost +
      maintenanceCost +
      packagingCost +
      deliveryCost +
      outsourcingCost
  );

  const costPerSheet = physicalSheets > 0 ? round4(totalProductionCost / physicalSheets) : 0;
  const costPerPrintedSide = printedSides > 0 ? round4(totalProductionCost / printedSides) : 0;

  const targetMarginPct = body.target_margin_pct !== undefined && body.target_margin_pct !== ''
    ? Math.min(95, requireNonNegativeNumber(body.target_margin_pct, 'Target margin %', 35))
    : 35;

  const suggestedFromMargin = targetMarginPct < 100
    ? round2(totalProductionCost / (1 - targetMarginPct / 100))
    : round2(totalProductionCost * 1.5);

  const proposedPrice = body.proposed_selling_price !== undefined && body.proposed_selling_price !== '' && Number(body.proposed_selling_price) > 0
    ? round2(Number(body.proposed_selling_price))
    : suggestedFromMargin;

  const expectedContribution = round2(proposedPrice - totalProductionCost);
  const profitMarginPct = proposedPrice > 0 ? round2((expectedContribution / proposedPrice) * 100) : 0;

  const customWidthMm = body.custom_width_mm ? Number(body.custom_width_mm) : null;
  const customHeightMm = body.custom_height_mm ? Number(body.custom_height_mm) : null;

  return {
    inputs: {
      paper_size: paperSize,
      custom_width_mm: customWidthMm,
      custom_height_mm: customHeightMm,
      gsm,
      paper_purchase_price: paperPricePerSheet,
      requested_sheets: requestedQty,
      physical_sheets: physicalSheets,
      printed_sides: printedSides,
      duplex,
      a5_two_up_on_a4: a5TwoUp,
      color_mode: colorMode,
      printer_profile_id: profile ? Number(profile.id) : null,
      printer_profile_name: profile ? String(profile.name) : 'Manual Rates',
    },
    breakdown: {
      paper_cost: paperCost,
      ink_cost: inkCost,
      wastage_cost: wastageCost,
      labour_cost: labourCost,
      electricity_cost: electricityCost,
      maintenance_cost: maintenanceCost,
      packaging_cost: packagingCost,
      delivery_cost: deliveryCost,
      outsourcing_cost: outsourcingCost,
      total_production_cost: totalProductionCost,
      cost_per_sheet: costPerSheet,
      cost_per_printed_side: costPerPrintedSide,
      suggested_selling_price: suggestedFromMargin,
      final_selling_price: proposedPrice,
      expected_contribution: expectedContribution,
      profit_margin_pct: profitMarginPct,
    },
  };
}
