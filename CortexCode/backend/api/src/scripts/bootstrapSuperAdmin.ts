import crypto from 'crypto';
import dotenv from 'dotenv';
import prisma from '../config/prisma';
import { hashPassword } from '../shared/utils/password';
import { MAIN_SUPER_ADMIN_EMAIL } from '../modules/admin/services/adminHierarchy';

dotenv.config();

async function bootstrapMainSuperAdmin() {
  const envPassword = process.env.MAIN_SUPER_ADMIN_PASSWORD?.trim();
  const initialPassword = envPassword || crypto.randomBytes(18).toString('base64url');
  const passwordHash = await hashPassword(initialPassword);

  const user = await prisma.user.upsert({
    where: { email: MAIN_SUPER_ADMIN_EMAIL },
    update: {
      role: 'SUPER_ADMIN',
      accountStatus: 'active',
      emailVerified: true,
      ...(envPassword ? { passwordHash, mustChangePassword: false } : {}),
    },
    create: {
      name: 'Yashash (Main Super Admin)',
      email: MAIN_SUPER_ADMIN_EMAIL,
      passwordHash,
      role: 'SUPER_ADMIN',
      accountStatus: 'active',
      emailVerified: true,
      mustChangePassword: !envPassword,
    },
  });

  await prisma.adminRole.upsert({
    where: { userId: user.id },
    update: {
      level: 'MAIN_SUPER_ADMIN',
      title: 'Main Super Admin',
      status: 'active',
    },
    create: {
      userId: user.id,
      level: 'MAIN_SUPER_ADMIN',
      title: 'Main Super Admin',
      status: 'active',
    },
  });

  console.log('=== CortexCode Main Super Admin Bootstrapped ===');
  console.log(`Email: ${MAIN_SUPER_ADMIN_EMAIL}`);
  if (envPassword) {
    console.log('Password: synced from MAIN_SUPER_ADMIN_PASSWORD');
  } else {
    console.log(`Initial One-Time Password: ${initialPassword}`);
    console.log('mustChangePassword: true (change immediately upon first login)');
  }
  await prisma.$disconnect();
}

bootstrapMainSuperAdmin().catch(async (err) => {
  console.error('Bootstrap failed:', err);
  await prisma.$disconnect();
  process.exit(1);
});
