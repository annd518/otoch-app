// Usage (PowerShell; the password never goes on the command line or into a file):
//   $env:ADMIN_PASSWORD = [Net.NetworkCredential]::new("", (Read-Host -AsSecureString "password")).Password
//   npm run admin:provision -- admin@otoch.app "Нэр" [--role SUPER_ADMIN|OPS|FINANCE|SUPPORT]
//   Remove-Item Env:ADMIN_PASSWORD
// Creates (or resets the password and role of) a back-office ADMIN account that
// signs in to the staff web with email + password. Never changes the role of an
// existing non-admin account.
import "dotenv/config";
import bcrypt from "bcryptjs";
import { z } from "zod";
import prisma from "../src/db/db.config";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? undefined : args[i + 1];
};
const positional = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));

const inputSchema = z
  .object({
    email: z.email().transform((e) => e.toLowerCase()),
    name: z.string().trim().min(2).max(100),
    adminRole: z.enum(["SUPER_ADMIN", "OPS", "FINANCE", "SUPPORT"]),
    password: z.string().min(12, "Нууц үг 12-оос доошгүй тэмдэгт"),
  });

async function main() {
  const input = inputSchema.parse({
    email: positional[0],
    name: positional[1],
    adminRole: flag("role") ?? "SUPER_ADMIN",
    password: process.env.ADMIN_PASSWORD ?? "",
  });
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing && existing.role !== "ADMIN") {
    console.error(`Refused: ${input.email} already has role ${existing.role}`);
    process.exitCode = 1;
    return;
  }
  const password = await bcrypt.hash(input.password, 10);
  const data = { name: input.name, role: "ADMIN" as const, adminRole: input.adminRole, password };
  const user = existing
    ? await prisma.user.update({ where: { id: existing.id }, data })
    : await prisma.user.create({ data: { email: input.email, ...data } });
  console.log(JSON.stringify({ status: existing ? "updated" : "created", id: user.id, email: user.email, adminRole: input.adminRole }));
}

void main()
  .catch((e) => {
    console.error(e?.name === "ZodError" ? "Буруу оролт: " + e.issues.map((i: { message: string }) => i.message).join("; ") : "Provisioning failed");
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
