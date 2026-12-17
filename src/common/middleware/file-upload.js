import multer from 'multer'
import { randomUUID } from 'node:crypto'
import { mkdir, open, realpath, unlink } from 'node:fs/promises'
import { basename, isAbsolute, resolve, sep } from 'node:path'
import { fileTypeFromBuffer, fileTypeFromFile } from 'file-type'
import { fileTypeEnum } from '../enums/file-type.enum.js'
import { badRequestException } from '../utils/exceptions.js'

const defaultUploadRoot = resolve(process.cwd(), 'uploads')
const defaultMaxFileSize = 5 * 1024 * 1024
const defaultMaxFileCount = 10
const requestUploadState = new WeakMap()

const normalizeMimeType = (mimeType) =>
  mimeType === fileTypeEnum.JPG ? fileTypeEnum.JPEG : mimeType

const isWithin = (root, path) => path === root || path.startsWith(`${root}${sep}`)

const getSafeRoot = (rootDirectory = defaultUploadRoot) => resolve(rootDirectory)

const getSafeDirectory = async ({ rootDirectory, storageFolder }) => {
  const configuredRoot = getSafeRoot(rootDirectory)
  const folder = String(storageFolder || 'general')
  if (isAbsolute(folder)) badRequestException('Invalid upload folder')

  await mkdir(configuredRoot, { recursive: true })
  const root = await realpath(configuredRoot)
  const directory = resolve(root, folder)
  if (!isWithin(root, directory)) badRequestException('Invalid upload folder')

  await mkdir(directory, { recursive: true })
  const realDirectory = await realpath(directory)
  if (!isWithin(root, realDirectory)) badRequestException('Invalid upload folder')

  return { root, directory: realDirectory }
}

const extensionByType = Object.freeze({
  [fileTypeEnum.JPEG]: '.jpg',
  [fileTypeEnum.JPG]: '.jpg',
  [fileTypeEnum.PNG]: '.png',
  [fileTypeEnum.PDF]: '.pdf'
})

const createFilename = (mimetype) =>
  `${Date.now()}-${randomUUID()}${extensionByType[normalizeMimeType(mimetype)] ?? '.bin'}`

const getRequestFiles = (req) => {
  if (req.file) return [req.file]
  if (Array.isArray(req.files)) return req.files
  if (req.files && typeof req.files === 'object') {
    return Object.values(req.files).flatMap((files) => Array.isArray(files) ? files : [])
  }
  return []
}

const getRequestState = (req, { rootDirectory = defaultUploadRoot, storageType = 'disk' } = {}) => {
  let state = requestUploadState.get(req)
  if (!state) {
    state = {
      rootDirectory: getSafeRoot(rootDirectory),
      storageType,
      paths: new Set()
    }
    requestUploadState.set(req, state)
  }
  return state
}

const removeFilePath = async (filePath, rootDirectory = defaultUploadRoot) => {
  if (typeof filePath !== 'string' || !filePath) return false
  const root = getSafeRoot(rootDirectory)
  const resolvedPath = resolve(filePath)
  if (!isWithin(root, resolvedPath) || resolvedPath === root) return false

  try {
    await unlink(resolvedPath)
    return true
  } catch {
    return false
  }
}

export const removeUploadedFile = async (file, options = {}) =>
  removeFilePath(file?.path, options.rootDirectory)

export const cleanupRequestUploads = async (req) => {
  const state = requestUploadState.get(req)
  if (!state) return

  await Promise.all([...state.paths].map((path) =>
    removeFilePath(path, state.rootDirectory)
  ))
  requestUploadState.delete(req)
}

export const releaseRequestUploads = (req) => {
  requestUploadState.delete(req)
}

export const removeStoredUpload = async ({
  image,
  storageFolder = 'general',
  rootDirectory = defaultUploadRoot
}) => {
  const expectedPrefix = `/uploads/${storageFolder}/`
  if (typeof image !== 'string' || !image.startsWith(expectedPrefix)) return false

  const filename = image.slice(expectedPrefix.length)
  if (!filename || basename(filename) !== filename) return false

  const { root, directory } = await getSafeDirectory({ rootDirectory, storageFolder })
  const filePath = resolve(directory, filename)
  if (!isWithin(root, filePath) || filePath === directory) return false
  return await removeFilePath(filePath, root)
}

const wrapMulterMiddleware = (middleware, options) => (req, res, next) => {
  const state = getRequestState(req, options)
  middleware(req, res, (error) => {
    if (error instanceof multer.MulterError) {
      const message = error.code === 'LIMIT_FILE_SIZE'
        ? 'File exceeds the configured size limit'
        : error.code === 'LIMIT_FILE_COUNT'
          ? 'Too many files'
          : error.code === 'LIMIT_UNEXPECTED_FILE'
            ? 'Unexpected file field or file count'
            : error.message
      error = new Error(message, { cause: 400 })
    }

    if (!error && options.storageType === 'disk') {
      for (const file of getRequestFiles(req)) {
        if (file?.path) state.paths.add(file.path)
      }
    }

    return next(error)
  })
}

const positiveInteger = (value, fallback, name) => {
  const parsed = value === undefined ? fallback : value
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    badRequestException(`${name} must be a positive integer`)
  }
  return parsed
}

const createUploadMiddleware = ({
  storageType = 'disk',
  storageFolder = 'general',
  rootDirectory = defaultUploadRoot,
  types = Object.values(fileTypeEnum),
  maxFileSize = defaultMaxFileSize,
  maxFileCount = defaultMaxFileCount,
  maxFieldSize = 64 * 1024,
  maxFields = 20
} = {}) => {
  if (storageType !== 'disk' && storageType !== 'memory') {
    badRequestException('Storage type must be disk or memory')
  }

  maxFileSize = positiveInteger(maxFileSize, defaultMaxFileSize, 'Maximum file size')
  maxFileCount = positiveInteger(maxFileCount, defaultMaxFileCount, 'Maximum file count')
  maxFieldSize = positiveInteger(maxFieldSize, 64 * 1024, 'Maximum field size')
  maxFields = positiveInteger(maxFields, 20, 'Maximum field count')

  const options = { storageType, storageFolder, rootDirectory }
  const storage = storageType === 'memory'
    ? multer.memoryStorage()
    : multer.diskStorage({
        destination: (req, file, callback) => {
          getSafeDirectory({ rootDirectory, storageFolder })
            .then(({ directory }) => callback(null, directory))
            .catch(callback)
        },
        filename: (req, file, callback) => callback(null, createFilename(file.mimetype))
      })

  const allowedTypes = new Set(types.map(normalizeMimeType))
  const uploader = multer({
    storage,
    limits: {
      fileSize: maxFileSize,
      files: maxFileCount,
      fieldSize: maxFieldSize,
      fields: maxFields,
      fieldNameSize: 100
    },
    fileFilter: (req, file, callback) => {
      if (allowedTypes.has(normalizeMimeType(file.mimetype))) {
        return callback(null, true)
      }
      callback(new Error('Unsupported file type', { cause: 400 }))
    }
  })

  const ensureCount = (maxCount) => {
    const count = positiveInteger(maxCount, 1, 'Maximum file count')
    if (count > maxFileCount) badRequestException('Maximum file count exceeds upload limit')
    return count
  }

  return {
    single: (fieldName) => wrapMulterMiddleware(uploader.single(fieldName), options),
    array: (fieldName, maxCount = 1) =>
      wrapMulterMiddleware(uploader.array(fieldName, ensureCount(maxCount)), options),
    fields: (fields) => {
      if (!Array.isArray(fields)) badRequestException('Upload fields must be an array')
      return wrapMulterMiddleware(uploader.fields(fields.map(({ name, maxCount = 1 }) => ({
        name,
        maxCount: ensureCount(maxCount)
      }))), options)
    },
    any: () => wrapMulterMiddleware(uploader.any(), options),
    none: () => wrapMulterMiddleware(uploader.none(), options)
  }
}

export const uploadFiles = createUploadMiddleware

export const checkFile = async ({
  file,
  types = Object.values(fileTypeEnum),
  storageType = 'disk',
  storageFolder = 'general',
  rootDirectory = defaultUploadRoot,
  ownedPaths = new Set()
}) => {
  const allowedTypes = types.map(normalizeMimeType)
  let detectedMimeType

  try {
    let detected
    if (storageType === 'memory') {
      detected = await fileTypeFromBuffer(file?.buffer)
    } else {
      const root = await realpath(getSafeRoot(rootDirectory))
      const actualPath = await realpath(file?.path)
      if (!isWithin(root, actualPath) || actualPath === root) {
        badRequestException('Invalid upload path')
      }
      detected = await fileTypeFromFile(actualPath)
    }
    detectedMimeType = normalizeMimeType(detected?.mime)
  } catch (error) {
    if (error?.cause === 400) throw error
    detectedMimeType = undefined
  }

  const declaredMimeType = normalizeMimeType(file?.mimetype)
  if (
    !detectedMimeType ||
    detectedMimeType !== declaredMimeType ||
    !allowedTypes.includes(detectedMimeType)
  ) {
    if (storageType === 'disk' && ownedPaths.has(file?.path)) {
      await removeUploadedFile(file, { rootDirectory })
      ownedPaths.delete(file.path)
    }
    badRequestException('Invalid file content')
  }

  file.mimetype = detectedMimeType
  if (storageType === 'memory') {
    const { directory } = await getSafeDirectory({ rootDirectory, storageFolder })
    const filename = createFilename(detectedMimeType)
    const filePath = resolve(directory, filename)
    const stateRoot = await realpath(getSafeRoot(rootDirectory))
    if (!isWithin(stateRoot, filePath)) badRequestException('Invalid upload path')

    const handle = await open(filePath, 'wx')
    ownedPaths.add(filePath)
    try {
      await handle.writeFile(file.buffer)
    } finally {
      await handle.close()
    }

    file.filename = filename
    file.destination = directory
    file.path = filePath
  }

  return file
}

export const processFile = ({
  storageType = 'disk',
  storageFolder = 'general',
  rootDirectory = defaultUploadRoot,
  types = Object.values(fileTypeEnum)
} = {}) => async (req, res, next) => {
  const files = getRequestFiles(req)
  if (files.length === 0) return next()

  const state = getRequestState(req, { rootDirectory, storageType })
  const checks = await Promise.allSettled(files.map((file) => checkFile({
    file,
    types,
    storageType,
    storageFolder,
    rootDirectory,
    ownedPaths: state.paths
  })))

  const failure = checks.find((result) => result.status === 'rejected')
  if (failure) {
    await cleanupRequestUploads(req)
    return next(failure.reason)
  }

  return next()
}
