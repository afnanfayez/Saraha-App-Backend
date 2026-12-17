export const fileTypeEnum = Object.freeze({
  JPEG: 'image/jpeg',
  JPG: 'image/jpg',
  PNG: 'image/png',
  PDF: 'application/pdf'
})

export const imageFileTypes = Object.freeze([
  fileTypeEnum.JPEG,
  fileTypeEnum.JPG,
  fileTypeEnum.PNG
])

export const fileTypeGroups = Object.freeze({
  images: imageFileTypes,
  documents: Object.freeze([fileTypeEnum.PDF])
})
