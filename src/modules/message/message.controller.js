import { Router } from 'express'
import { auth, optionalAuth } from '../../common/middleware/authentication.js'
import { validation } from '../../common/middleware/validator.js'
import {
  uploadFiles,
  processFile,
  cleanupRequestUploads,
  releaseRequestUploads
} from '../../common/middleware/file-upload.js'
import { imageFileTypes } from '../../common/enums/file-type.enum.js'
import { successResponse } from '../../common/utils/response.js'
import {
  deleteMessageSchema,
  getMessagesSchema,
  sendMessageSchema
} from './message.validation.js'
import { createMessage, deleteMessage, getMessages } from './message.service.js'

export const messageController = Router({
  caseSensitive: true,
  strict: true,
  mergeParams: true
})

const uploadOptions = {
  storageType: 'disk',
  storageFolder: 'messages',
  types: imageFileTypes
}
const uploadAttachments = uploadFiles(uploadOptions)

const cleanupUploadOnError = (error, req, res, next) => {
  cleanupRequestUploads(req).then(() => next(error), next)
}

const sendMessage = async (req, res) => {
  try {
    const message = await createMessage({
      receiverId: req.validated.params.receiverId,
      senderId: req.user?._id,
      content: req.validated.body.content,
      files: req.validated.files
    })

    releaseRequestUploads(req)

    return successResponse({
      res,
      status: 201,
      message: 'Message sent successfully',
      data: message
    })
  } catch (error) {
    await cleanupRequestUploads(req)
    throw error
  }
}

messageController.post(
  '/send-message/:receiverId',
  uploadAttachments.array('attachments', 3),
  processFile(uploadOptions),
  validation(sendMessageSchema),
  sendMessage,
  cleanupUploadOnError
)

messageController.post(
  '/send-message-by-login/:receiverId',
  optionalAuth(),
  uploadAttachments.array('attachments', 3),
  processFile(uploadOptions),
  validation(sendMessageSchema),
  sendMessage,
  cleanupUploadOnError
)

messageController.get(
  '/',
  auth(),
  validation(getMessagesSchema),
  async (req, res) => {
    const data = await getMessages({ user: req.user, ...req.validated.query })

    return successResponse({ res, data })
  }
)

messageController.delete(
  '/:messageId',
  auth(),
  validation(deleteMessageSchema),
  async (req, res) => {
    await deleteMessage({
      messageId: req.validated.params.messageId,
      user: req.user
    })

    return successResponse({ res, message: 'Message deleted successfully' })
  }
)
