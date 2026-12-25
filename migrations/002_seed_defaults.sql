-- PRINTPIX STUDIOS — Default Business Configuration, Departments, Categories & Printer Profiles

INSERT IGNORE INTO business_settings (
  id, business_name, brand_name, tagline, currency_code, currency_symbol, timezone, date_format, payment_methods_json
) VALUES (
  1,
  'AKIF''S CREATIVE HUB',
  'PRINTPIX STUDIOS',
  'Printing • Publishing • Creative Solutions',
  'INR',
  '₹',
  'Asia/Kolkata',
  'DD/MM/YYYY',
  JSON_ARRAY('Cash', 'UPI', 'Bank', 'Other')
);

INSERT IGNORE INTO departments (code, name, description, sort_order) VALUES
  ('PRINTING', 'PRINTING', 'A4 colour & B&W, A5 pamphlets, flyers, visiting cards, invitations, posters, stickers, menus, brochures, certificates, binding & lamination', 1),
  ('PUBLISHING', 'PUBLISHING', 'Children''s colouring books, drawing books, activity books, original superhero books, AI FOR STUDENTS, comics, storybooks, handwriting books & PDF editions', 2),
  ('HANDWRITING', 'HANDWRITING', 'Assignments, lab records, practical records, projects & portfolios', 3),
  ('CREATIVE_PRODUCTS', 'CREATIVE PRODUCTS', 'A4 sketches, bookmarks, notebooks, book covers, art prints, stickers, flashcards & planners', 4),
  ('DIGITAL_SERVICES', 'DIGITAL SERVICES', 'Website development, digital invitations, poster design, menu design, social media designs & business promotional packages', 5);

INSERT IGNORE INTO expense_categories (name, cost_nature) VALUES
  ('Paper', 'Variable'),
  ('Ink', 'Variable'),
  ('Packaging', 'Variable'),
  ('Electricity', 'Fixed'),
  ('Internet', 'Fixed'),
  ('Maintenance', 'Fixed'),
  ('Printer repair', 'Fixed'),
  ('Marketing', 'Variable'),
  ('Transport', 'Variable'),
  ('Courier', 'Variable'),
  ('Outsourcing', 'Variable'),
  ('Equipment', 'Fixed'),
  ('Other', 'Variable');

INSERT IGNORE INTO printer_profiles (name, model_info, color_mode, ink_cost_per_color_side, ink_cost_per_bw_side, maintenance_cost_per_sheet, electricity_cost_per_sheet, default_wastage_pct) VALUES
  ('InkTank Color Studio', 'High-Volume Refillable Inkjet (A4/A3)', 'Both', 1.4000, 0.3000, 0.2000, 0.1200, 3.00),
  ('Laser Production Monochrome', 'High-Speed Duplex Laser (B&W)', 'B&W', 0.0000, 0.3500, 0.2500, 0.1800, 2.00),
  ('Digital Color Press', 'Heavy GSM Card & Photo Press', 'Color', 3.2000, 0.6500, 0.5500, 0.3000, 4.00);
