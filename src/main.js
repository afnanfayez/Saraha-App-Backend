import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import { resolve } from 'node:path'
import { ORIGINS, port } from './config/config.service.js'
import { dbConnect } from './database/connection.js'
import { redisConnect } from './database/redis.connection.js'
import { authController } from './modules/auth/index.js'
import { userController } from './modules/user/index.js'
import { messageController } from './modules/message/index.js'
import { globalErrorHandler } from './common/middleware/error-handler.js'

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin || ORIGINS.includes(origin)) {
      return callback(null, true)
    }
    return callback(new Error('Not allowed by CORS', { cause: 403 }))
  }
}

if (process.env.NODE_ENV === 'production') {
  console.log = () => {}
}

const bootstrap = async () => {
  const app = express()

  app.set('trust proxy', 1)
  app.use(morgan('dev'))
  app.use(helmet())
  app.use(cors(corsOptions))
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
  app.use('/message', messageController)

  app.use(globalErrorHandler)

  app.listen(port, () => {
    console.log(`Server is running on port ${port}`)
  })
}

bootstrap()
