import express from 'express'
import cors from 'cors'
import { resolve } from 'node:path'
import { port } from './config/config.service.js'
import { dbConnect } from './database/connection.js'
import { redisConnect } from './database/redis.connection.js'
import { authController } from './modules/auth/index.js'
import { userController } from './modules/user/index.js'
import { globalErrorHandler } from './common/middleware/error-handler.js'

const bootstrap = async () => {
  const app = express()

  app.use(cors())
  app.use(express.json())
  app.use('/uploads', express.static(resolve(process.cwd(), 'uploads'), {
    dotfiles: 'deny',
    index: false
  }))

  await dbConnect()
  await redisConnect()

  app.get('/', (req, res) => {
    return res.status(200).json({ message: "I'm alive" })
  })

  app.use('/auth', authController)
  app.use('/user', userController)

  app.use(globalErrorHandler)

  app.listen(port, () => {
    console.log(`Server is running on port ${port}`)
  })
}

bootstrap()
