import mongoose from 'mongoose'
import { env } from '../config/env.js'
import { connectDatabase } from '../database/connect.js'
import { User } from '../models/user.model.js'

const email = process.argv[2]?.trim().toLowerCase()

if (!env.adminProvisioningEnabled) {
  console.error('Admin provisioning is disabled. Set ADMIN_PROVISIONING_ENABLED=true temporarily.')
  process.exitCode = 1
} else if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: npm run admin:provision -- <email>')
  process.exitCode = 1
} else {
  try {
    await connectDatabase()
    const user = await User.findOne({ email })

    if (!user) {
      console.error('No account found for that email. Create a fan account before provisioning.')
      process.exitCode = 1
    } else {
      user.role = 'admin'
      await user.save()
      console.log(`Admin role provisioned for ${user.email}`)
    }
  } catch (error) {
    console.error(
      'Admin provisioning failed',
      error instanceof Error ? error.name : 'UnknownError',
    )
    process.exitCode = 1
  } finally {
    await mongoose.disconnect()
  }
}
