import { langEnum } from '../enums/lang.enum.js'

export const validation = (schemaOrFactory) => (req, res, next) => {
  const language = req.headers['accept-language'] === String(langEnum.AR)
    ? langEnum.AR
    : langEnum.EN
  const schema = typeof schemaOrFactory === 'function'
    ? schemaOrFactory(language)
    : schemaOrFactory
  const { success, error, data } = schema.safeParse({
    body: req.body,
    params: req.params,
    query: req.query,
    headers: req.headers,
    file: req.file,
    files: req.files
  })

  if (!success) {
    throw error
  }

  req.validated = data
  return next()
}
