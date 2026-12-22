import { Router } from 'express'
import { getChatMessages, postChatMessage } from '../controllers/chat.controller.js'
import { authenticate } from '../middleware/authenticate.js'

export const chatRouter = Router()

chatRouter.post('/:id/chat', authenticate, postChatMessage)
chatRouter.get('/:id/chat', authenticate, getChatMessages)
