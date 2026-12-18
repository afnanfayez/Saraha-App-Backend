import { Router } from 'express'
import { auth, authorization } from '../../common/middleware/index.js'
import { roleEnum } from '../../common/enums/role.enum.js'
import { successResponse } from '../../common/utils/response.js'
import { validation } from '../../common/middleware/validator.js'
import {
  getUserProfile,
  profile,
  updateProfileImage
} from './user.service.js'
import {
  userProfileSchema,
  userUploadParamsSchema,
  userUploadSchema
} from './user.validation.js'
import {
  uploadFiles,
  processFile,
  cleanupRequestUploads,
  releaseRequestUploads
} from '../../common/middleware/file-upload.js'
import { imageFileTypes } from '../../common/enums/file-type.enum.js'
import {
  badRequestException,
  forbiddenException
} from '../../common/utils/exceptions.js'

export const userController = Router({
  caseSensitive: true,
  strict: true,
  mergeParams: true
})

userController.get(
  '/user-profile/:userId',
  validation(userProfileSchema),
  async (req, res) => {
    const user = await getUserProfile(req.validated.params.userId)

    return successResponse({
      res,
      data: user
    })
  }
)

userController.use(auth())

const uploadUserImage = uploadFiles({
  storageType: 'disk',
  storageFolder: 'users',
  types: imageFileTypes
})

const authorizeOwnProfile = (req, res, next) => {
  if (req.validated.params.id.toLowerCase() !== String(req.user.id).toLowerCase()) {
    forbiddenException('You can only update your own profile image')
  }
  next()
}

const cleanupUploadOnError = (error, req, res, next) => {
  cleanupRequestUploads(req).then(() => next(error), next)
}

userController.post(
  '/:id',
  validation(userUploadParamsSchema),
  authorizeOwnProfile,
  uploadUserImage.single('image'),
  processFile({
    storageType: 'disk',
    storageFolder: 'users',
    types: imageFileTypes
  }),
  validation(userUploadSchema),
  async (req, res) => {
    if (!req.file) badRequestException('Image file is required')

    try {
      const user = await updateProfileImage({
        userId: req.validated.params.id,
        file: req.validated.file
      })

      releaseRequestUploads(req)

      return successResponse({
        res,
        message: 'Image uploaded successfully',
        data: {
          userId: user.id,
          image: user.image,
          filename: req.validated.file.filename,
          originalname: req.validated.file.originalname,
          mimetype: req.validated.file.mimetype,
          size: req.validated.file.size
        }
      })
    } catch (error) {
      await cleanupRequestUploads(req)
      throw error
    }
  },
  cleanupUploadOnError
)

userController.get('/profile', async (req, res) => {
  const user = await profile(req.user)

  return successResponse({
    res,
    data: user
  })
})

userController.get(
  '/admin-profile',
  authorization([roleEnum.admin]),
  async (req, res) => {
    const user = await profile(req.user)

    return successResponse({
      res,
      data: user
    })
  }
)
