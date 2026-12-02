// Promotes an existing user to admin: npm run make-admin -- someone@example.com
// Signup always creates customers, so this is how the first admin is created.
import "../env.js";
import { connectDB, sequelize } from "../db/index.js";
import { User } from "../models/user.model.js";

const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  console.error("Usage: npm run make-admin -- <email>");
  process.exit(1);
}

try {
  await connectDB();
  const user = await User.findOne({ where: { email } });
  if (!user) {
    console.error(`No user found with email ${email}`);
    process.exitCode = 1;
  } else {
    await user.update({ role: "admin" });
    console.log(`${email} is now an admin`);
  }
} finally {
  await sequelize.close();
}
