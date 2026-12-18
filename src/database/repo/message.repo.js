import { messageModel } from '../models/message.model.js'
import baseRepo from './base.repo.js'

const messageRepo = baseRepo(messageModel)

export default messageRepo
