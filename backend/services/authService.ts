import bcrypt from 'bcryptjs';
import { Request } from 'express';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { execute, query, testDatabaseConnection, withTransaction } from '../database/mysql.ts';
import { AuthUser, resolveAuthenticatedUser, UserRole } from '../middleware/auth.ts';
import { logAudit } from '../utils/audit.ts';
import { generateUid } from '../utils/helpers.ts';
import { HttpError, optionalString, requireEmail, requireEnum, requireString } from '../validators/common.ts';

const ROLES: readonly UserRole[] = ['Owner', 'Manager', 'Employee'];

export async function getSystemStatus(req: Request) {
  const dbStatus = await testDatabaseConnection();
  if (!dbStatus.connected || !dbStatus.migrationsReady) {
    return {
      dbReady: false,
      dbStatus,
      needsFirstRunSetup: false,
      authenticated: false,
      user: null,
      brand: {
        brand_name: 'PRINTPIX STUDIOS',
        business_name: "AKIF'S CREATIVE HUB",
        tagline: 'Printing • Publishing • Creative Solutions',
        currency_symbol: '₹',
      },
    };
  }

  const countRows = await query<RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM users');
  const needsFirstRunSetup = Number(countRows[0]?.cnt || 0) === 0;

  const settingsRows = await query<RowDataPacket[]>(
    'SELECT brand_name, business_name, tagline, logo_file_id, currency_symbol, currency_code, timezone, date_format, gstin, address, phone, email, tax_enabled, default_tax_percent, max_upload_mb FROM business_settings WHERE id = 1 LIMIT 1'
  );
  const brand = settingsRows[0] || {
    brand_name: 'PRINTPIX STUDIOS',
    business_name: "AKIF'S CREATIVE HUB",
    tagline: 'Printing • Publishing • Creative Solutions',
    currency_symbol: '₹',
  };

  const user = needsFirstRunSetup ? null : await resolveAuthenticatedUser(req);

  return {
    dbReady: true,
    dbStatus,
    needsFirstRunSetup,
    authenticated: Boolean(user),
    user,
    brand,
  };
}

export async function setupFirstOwner(
  body: Record<string, unknown>,
  ipAddress: string | null
): Promise<AuthUser> {
  const fullName = requireString(body.full_name, 'Owner Full Name', 120);
  const email = requireEmail(body.email, 'Owner Email');
  const phone = optionalString(body.phone, 30);
  const password = requireString(body.password, 'Password', 128);
  if (password.length < 8) {
    throw new HttpError(400, 'Password must be at least 8 characters long.');
  }

  const businessName = optionalString(body.business_name, 160);
  const businessAddress = optionalString(body.address, 500);
  const businessPhone = optionalString(body.business_phone, 40);

  const passwordHash = await bcrypt.hash(password, 12);
  const userUid = generateUid();

  return withTransaction(async (conn) => {
    const [countRows] = await conn.query<RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM users FOR UPDATE');
    if (Number(countRows[0]?.cnt || 0) > 0) {
      throw new HttpError(403, 'Initial Owner account has already been set up. Please sign in.');
    }

    const [insertRes] = await conn.execute<ResultSetHeader>(
      `INSERT INTO users (user_uid, full_name, email, phone, password_hash, role, is_active, last_login_at)
       VALUES (?, ?, ?, ?, ?, 'Owner', 1, NOW())`,
      [userUid, fullName, email, phone, passwordHash]
    );

    if (businessName || businessAddress || businessPhone) {
      await conn.execute(
        `UPDATE business_settings
         SET business_name = COALESCE(?, business_name),
             address = COALESCE(?, address),
             phone = COALESCE(?, phone),
             email = COALESCE(?, email)
         WHERE id = 1`,
        [businessName, businessAddress, businessPhone || phone, email]
      );
    }

    await logAudit(conn, {
      userId: insertRes.insertId,
      action: 'FIRST_RUN_OWNER_SETUP',
      entityType: 'users',
      entityId: insertRes.insertId,
      summary: `Initial Owner account created for ${email}`,
      ipAddress,
    });

    return {
      id: insertRes.insertId,
      user_uid: userUid,
      full_name: fullName,
      email,
      phone,
      role: 'Owner',
      is_active: true,
    };
  });
}

export async function loginUser(
  body: Record<string, unknown>,
  ipAddress: string | null
): Promise<AuthUser> {
  const email = requireEmail(body.email, 'Email');
  const password = requireString(body.password, 'Password', 128);

  const rows = await query<RowDataPacket[]>(
    'SELECT id, user_uid, full_name, email, phone, password_hash, role, is_active FROM users WHERE email = ? LIMIT 1',
    [email]
  );
  const row = rows[0];
  if (!row) {
    throw new HttpError(401, 'Invalid email or password.');
  }
  if (!row.is_active) {
    throw new HttpError(403, 'This user account is deactivated. Contact the Owner.');
  }

  const valid = await bcrypt.compare(password, String(row.password_hash));
  if (!valid) {
    throw new HttpError(401, 'Invalid email or password.');
  }

  await execute('UPDATE users SET last_login_at = NOW() WHERE id = ?', [row.id]);
  await logAudit(null, {
    userId: Number(row.id),
    action: 'LOGIN',
    entityType: 'users',
    entityId: Number(row.id),
    summary: `User signed in (${email})`,
    ipAddress,
  });

  return {
    id: Number(row.id),
    user_uid: String(row.user_uid),
    full_name: String(row.full_name),
    email: String(row.email),
    phone: row.phone ? String(row.phone) : null,
    role: row.role as UserRole,
    is_active: Boolean(row.is_active),
  };
}

export async function changePassword(
  userId: number,
  body: Record<string, unknown>,
  ipAddress: string | null
): Promise<void> {
  const currentPassword = requireString(body.current_password, 'Current password', 128);
  const newPassword = requireString(body.new_password, 'New password', 128);
  if (newPassword.length < 8) {
    throw new HttpError(400, 'New password must be at least 8 characters long.');
  }

  const rows = await query<RowDataPacket[]>('SELECT id, password_hash FROM users WHERE id = ? LIMIT 1', [userId]);
  if (!rows[0]) throw new HttpError(404, 'User not found.');

  const matches = await bcrypt.compare(currentPassword, String(rows[0].password_hash));
  if (!matches) {
    throw new HttpError(400, 'Current password is incorrect.');
  }

  const nextHash = await bcrypt.hash(newPassword, 12);
  await execute('UPDATE users SET password_hash = ? WHERE id = ?', [nextHash, userId]);
  await logAudit(null, {
    userId,
    action: 'PASSWORD_CHANGE',
    entityType: 'users',
    entityId: userId,
    summary: 'User updated account password',
    ipAddress,
  });
}

export async function listUsers() {
  return query<RowDataPacket[]>(
    'SELECT id, user_uid, full_name, email, phone, role, is_active, last_login_at, created_at FROM users ORDER BY id ASC'
  );
}

export async function createUser(body: Record<string, unknown>, actorId: number, ipAddress: string | null) {
  const fullName = requireString(body.full_name, 'Full Name', 120);
  const email = requireEmail(body.email, 'Email');
  const phone = optionalString(body.phone, 30);
  const role = requireEnum(body.role, ROLES, 'Role', 'Employee');
  const password = requireString(body.password, 'Password', 128);
  if (password.length < 8) {
    throw new HttpError(400, 'Password must be at least 8 characters.');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const uid = generateUid();
  const res = await execute(
    `INSERT INTO users (user_uid, full_name, email, phone, password_hash, role, is_active)
     VALUES (?, ?, ?, ?, ?, ?, 1)`,
    [uid, fullName, email, phone, passwordHash, role]
  );

  await logAudit(null, {
    userId: actorId,
    action: 'CREATE_USER',
    entityType: 'users',
    entityId: res.insertId,
    summary: `Created ${role} user ${email}`,
    ipAddress,
  });

  return { id: res.insertId, user_uid: uid, full_name: fullName, email, phone, role, is_active: true };
}

export async function updateUser(
  targetUserId: number,
  body: Record<string, unknown>,
  actorId: number,
  ipAddress: string | null
) {
  const existing = await query<RowDataPacket[]>('SELECT id, role, is_active FROM users WHERE id = ? LIMIT 1', [targetUserId]);
  if (!existing[0]) throw new HttpError(404, 'User not found.');

  const fullName = body.full_name !== undefined ? requireString(body.full_name, 'Full Name', 120) : undefined;
  const phone = body.phone !== undefined ? optionalString(body.phone, 30) : undefined;
  const role = body.role !== undefined ? requireEnum(body.role, ROLES, 'Role') : undefined;
  const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : undefined;

  if (targetUserId === actorId && isActive === 0) {
    throw new HttpError(400, 'You cannot deactivate your own Owner session.');
  }

  let newHash: string | undefined;
  if (typeof body.password === 'string' && body.password.trim()) {
    if (body.password.trim().length < 8) {
      throw new HttpError(400, 'Reset password must be at least 8 characters.');
    }
    newHash = await bcrypt.hash(body.password.trim(), 12);
  }

  await execute(
    `UPDATE users SET
       full_name = COALESCE(?, full_name),
       phone = COALESCE(?, phone),
       role = COALESCE(?, role),
       is_active = COALESCE(?, is_active),
       password_hash = COALESCE(?, password_hash)
     WHERE id = ?`,
    [fullName ?? null, phone ?? null, role ?? null, isActive ?? null, newHash ?? null, targetUserId]
  );

  await logAudit(null, {
    userId: actorId,
    action: 'UPDATE_USER',
    entityType: 'users',
    entityId: targetUserId,
    summary: `Updated user #${targetUserId}`,
    ipAddress,
  });
}
