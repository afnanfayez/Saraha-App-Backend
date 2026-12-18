import { z } from 'zod'
import { langEnum } from '../../common/enums/lang.enum.js'
import { messageTypeEnum } from '../../common/enums/message-type.enum.js'
import { imageFileTypes } from '../../common/enums/file-type.enum.js'
import { gf } from '../../common/utils/general-fields.js'

const attachmentSchema = z.object({
  originalname: z.string(),
  mimetype: z.string().refine((value) => imageFileTypes.includes(value), {
    error: 'Unsupported image type'
  }),
  filename: z.string().min(1),
  path: z.string().min(1),
  size: z.number().int().positive().max(5 * 1024 * 1024)
})

export const sendMessageSchema = (lang = langEnum.EN) => z.object({
  params: z.strictObject({
    receiverId: gf.id(lang)
  }),
  body: z.strictObject({
    content: z.string().trim().min(5).max(5000).optional()
  }).default({}),
  files: z.array(attachmentSchema).max(3).optional()
}).superRefine((data, ctx) => {
  if (!data.body.content && !data.files?.length) {
    ctx.addIssue({
      code: 'custom',
      path: ['body', 'content'],
      message: 'Content or attachments is required'
    })
  }
})

export const getMessagesSchema = () => z.object({
  query: z.strictObject({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(10),
    type: z.enum(Object.values(messageTypeEnum)).default(messageTypeEnum.received)
  })
})

export const deleteMessageSchema = (lang = langEnum.EN) => z.object({
  params: z.strictObject({
    messageId: gf.id(lang)
  })
})
