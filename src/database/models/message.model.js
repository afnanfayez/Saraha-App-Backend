import mongoose from 'mongoose'

const messageSchema = new mongoose.Schema(
  {
    receiverId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    content: {
      type: String,
      trim: true,
      minLength: 5,
      maxLength: 5000,
      required: function () {
        return !this.attachments || this.attachments.length < 1
      }
    },
    attachments: [String]
  },
  {
    timestamps: true,
    strict: true,
    strictQuery: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true }
  }
)

export const messageModel =
  mongoose.models.Message || mongoose.model('Message', messageSchema)
