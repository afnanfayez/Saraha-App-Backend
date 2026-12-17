export const applicationException = ({
  message = 'Internal Server Error',
  cause = 500,
  retryAfter
}) => {
  const error = new Error(message, { cause })
  if (Number.isSafeInteger(retryAfter) && retryAfter > 0) {
    error.retryAfter = retryAfter
  }
  throw error
}

export const notFoundException = (message) =>
  applicationException({ message, cause: 404 })

export const unauthorizedException = (message) =>
  applicationException({ message, cause: 401 })

export const conflictException = (message, retryAfter) =>
  applicationException({ message, cause: 409, retryAfter })

export const forbiddenException = (message) =>
  applicationException({ message, cause: 403 })

export const badRequestException = (message) =>
  applicationException({ message, cause: 400 })

export const tooManyRequestsException = (message, retryAfter) =>
  applicationException({ message, cause: 429, retryAfter })
