import { z } from 'zod'
import { langEnum } from '../../common/enums/lang.enum.js'
import { gf } from '../../common/utils/general-fields.js'
import { imageFileTypes } from '../../common/enums/file-type.enum.js'

const uploadParams = (lang = langEnum.EN) => z.strictObject({
  id: gf.id(lang)
})

export const userProfileSchema = (lang = langEnum.EN) => z.object({
  params: z.strictObject({
    userId: gf.id(lang)
  })
})

export const userUploadParamsSchema = (lang = langEnum.EN) => z.object({
  params: uploadParams(lang)
})

export const userUploadSchema = (lang = langEnum.EN) => z.object({
  body: z.object({}).passthrough().default({}),
  params: uploadParams(lang),
  file: z.object({
    originalname: z.string(),
    mimetype: z.string().refine((value) => imageFileTypes.includes(value), {
      error: 'Unsupported image type'
    }),
    filename: z.string().min(1),
    path: z.string().min(1),
    size: z.number().int().positive().max(5 * 1024 * 1024)
  })
})
