import { Schema, model } from 'mongoose'

export type UserRole = 'fan' | 'admin'

export interface UserRecord {
  _id: { toString(): string }
  name: string
  email: string
  passwordHash: string
  role: UserRole
  isActive: boolean
  createdAt: Date
  updatedAt: Date
}

const userSchema = new Schema<UserRecord>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['fan', 'admin'], default: 'fan', required: true },
    isActive: { type: Boolean, default: true, required: true, select: false },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_document, value: Record<string, unknown>) => {
        delete value.passwordHash
        delete value.isActive
        delete value.__v
        return value
      },
    },
  },
)

userSchema.index({ role: 1 })

export const User = model<UserRecord>('User', userSchema)
