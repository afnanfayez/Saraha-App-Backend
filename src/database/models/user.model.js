import mongoose from 'mongoose'
import { genderEnum } from '../../common/enums/gender.enum.js'
import { roleEnum } from '../../common/enums/role.enum.js'
import { providerEnum } from '../../common/enums/provider.enum.js'

const userSchema = new mongoose.Schema(
  {
    firstName: {
      type: String,
      required: true,
      trim: true,
      minLength: 2,
      maxLength: 50
    },
    lastName: {
      type: String,
      required: false,
      trim: true,
      minLength: 2,
      maxLength: 50
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      minLength: 3,
      maxLength: 254,
      unique: true
    },
    password: {
      type: String,
      required: function () {
        return this.provider === providerEnum.system
      }
    },
    phone: {
      type: String
    },
    gender: {
      type: Number,
      enum: Object.values(genderEnum),
      default: genderEnum.male
    },
    role: {
      type: Number,
      enum: Object.values(roleEnum),
      default: roleEnum.user
    },
    provider: {
      type: Number,
      enum: Object.values(providerEnum),
      default: providerEnum.system
    },
    image: {
      type: String
    },
    confirmEmail: {
      type: Date
    },
    changeCredentialsAt: {
      type: Date
    }
  },
  {
    timestamps: true,
    strict: true,
    strictQuery: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true }
  }
)

userSchema.virtual('username')
  .set(function (value) {
    const [firstName, ...lastNameParts] = String(value).trim().split(/\s+/)
    const lastName = lastNameParts.join(' ')
    this.set({ firstName, lastName: lastName || undefined })
  })
  .get(function () {
    return [this.firstName, this.lastName].filter(Boolean).join(' ')
  })

export const userModel = mongoose.model('User', userSchema)
