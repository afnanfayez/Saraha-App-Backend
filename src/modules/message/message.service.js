import messageRepo from '../../database/repo/message.repo.js'
import userRepo from '../../database/repo/user.repo.js'
import { messageTypeEnum } from '../../common/enums/message-type.enum.js'
import { notFoundException } from '../../common/utils/exceptions.js'

export const createMessage = async ({ receiverId, senderId, content, files = [] }) => {
  const receiver = await userRepo.findById({ id: receiverId })
  if (!receiver) notFoundException('Receiver not found')

  const data = {
    receiverId,
    content,
    attachments: files.map((file) => `/uploads/messages/${file.filename}`)
  }
  if (senderId) data.senderId = senderId

  return await messageRepo.create({ data })
}

export const getMessages = async ({ user, page, limit, type }) => {
  const filter = type === messageTypeEnum.sent
    ? { senderId: user._id }
    : { receiverId: user._id }

  const [messages, totalDocs] = await Promise.all([
    messageRepo.find({ filter, page, limit, sort: { createdAt: -1 } }),
    messageRepo.countDocuments({ filter })
  ])
  const totalPages = Math.ceil(totalDocs / limit)

  return {
    messages,
    meta: {
      totalDocs,
      currentPage: page,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1
    }
  }
}

export const deleteMessage = async ({ messageId, user }) => {
  const message = await messageRepo.findOneAndDelete({
    filter: { _id: messageId, receiverId: user._id }
  })
  if (!message) notFoundException('Message not found')

  return message
}
