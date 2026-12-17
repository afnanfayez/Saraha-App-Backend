import userRepo from '../../database/repo/user.repo.js'
import { notFoundException } from '../../common/utils/exceptions.js'
import { removeStoredUpload } from '../../common/middleware/file-upload.js'

export const profile = (user) => {
  const profileData = user.toObject({ virtuals: true })
  delete profileData.password
  delete profileData.phone
  delete profileData.changeCredentialsAt
  delete profileData.confirmEmail
  delete profileData.role
  delete profileData.provider
  delete profileData.__v
  return profileData
}

export const getUserProfile = async (userId) => {
  const user = await userRepo.findById({
    id: userId,
    projection: {
      password: 0,
      phone: 0,
      confirmEmail: 0,
      changeCredentialsAt: 0,
      __v: 0,
      createdAt: 0,
      updatedAt: 0,
      role: 0,
      provider: 0
    }
  })

  if (!user) {
    notFoundException('User not found')
  }

  return user
}

export const updateProfileImage = async ({ userId, file }) => {
  const currentUser = await userRepo.findById({ id: userId })
  if (!currentUser) notFoundException('User not found')

  const image = `/uploads/users/${file.filename}`
  const updatedUser = await userRepo.findByIdAndUpdate({
    id: userId,
    update: { $set: { image } }
  })

  if (!updatedUser) notFoundException('User not found')
  if (currentUser.image && currentUser.image !== image) {
    await removeStoredUpload({ image: currentUser.image, storageFolder: 'users' })
  }

  return updatedUser
}
