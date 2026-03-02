import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import { projectService } from '../service/project'
import { aiService, ChatMessage, ToolDefinition } from '../service/ai'
import { prisma } from '../db'
import { fileService } from '../service/file'
import { readFileSync } from 'node:fs'

const app = new Hono()

const createSchema = z.object({
  name: z.string().min(1),
  coverImageId: z.string().optional(),
})

const updateSchema = z.object({
  name: z.string().min(1).optional(),
  coverImageId: z.string().optional().nullable(),
})

const chatSchema = z.object({
  messages: z.array(
    z.object({
      role: z.enum(['user', 'assistant']),
      content: z.string(),
      imageIds: z.array(z.string()).optional(),
    }),
  ),
})

const suggestProjectSchemaTool: ToolDefinition = {
  name: 'suggest_project_schema',
  description:
    'Suggests a project name and a list of categories (with custom options/fields) based on the user request or uploaded images.',
  schema: z.object({
    projectName: z.string().describe('A catchy, concise name for the project.'),
    categories: z.array(
      z.object({
        name: z
          .string()
          .describe(
            'Name of the category, e.g., Characters, Equipment, Poses.',
          ),
        description: z
          .string()
          .describe('Short description of what this category stores.'),
        options: z
          .array(z.string())
          .describe(
            'List of custom fields to extract, e.g., ["color", "style", "material"].',
          ),
      }),
    ),
  }),
}

const route = app
  .post('/chat', zValidator('json', chatSchema), async (c) => {
    try {
      const { messages } = c.req.valid('json')

      const chatMessages: ChatMessage[] = []

      // Add system prompt
      chatMessages.push({
        role: 'system',
        content: `You are a helpful AI assistant tasked with designing a no-code database schema for a user's project.
The user wants to extract data from images or organize assets.
A project contains multiple Categories (tables). Each Category has a name, description, and custom 'options' (fields/properties to extract, like color, size, style, etc).
Your goal is to understand what the user wants to achieve, optionally ask clarifying questions, and then use the 'suggest_project_schema' tool to present a finalized schema design.
If the user uploads images without text, assume they want a schema that can extract the data present in those images.
Be conversational, concise, and helpful.`,
      })

      for (const msg of messages) {
        const chatMsg: ChatMessage = {
          role: msg.role,
          content: msg.content,
        }

        if (msg.imageIds && msg.imageIds.length > 0) {
          const images = []
          for (const id of msg.imageIds) {
            const asset = await prisma.asset.findUnique({ where: { id } })
            if (asset) {
              try {
                const actualPath = `data/files/${asset.path}`
                const buffer = readFileSync(actualPath)
                // Convert buffer to File object for AI service
                const mimeType = fileService.getMimeType(actualPath)
                const file = new File([buffer], asset.name, { type: mimeType })
                images.push(file)
              } catch (e) {
                console.error(
                  `Failed to read asset file for chat: data/files/${asset.path}`,
                  e,
                )
              }
            }
          }
          if (images.length > 0) {
            chatMsg.images = images
          }
        }

        chatMessages.push(chatMsg)
      }

      const result = await aiService.chatWithTools(
        chatMessages,
        [suggestProjectSchemaTool],
        'step_analyze_model',
      )

      return c.json(result)
    } catch (e: any) {
      console.error('Chat error', e)
      return c.json({ error: e.message || 'Failed to process chat' }, 500)
    }
  })
  .get('/', async (c) => {
    const projects = await projectService.listProjects()
    return c.json(projects)
  })
  .post('/', zValidator('json', createSchema), async (c) => {
    const data = c.req.valid('json')
    const project = await projectService.createProject(data)
    return c.json(project, 201)
  })
  .get('/:id', async (c) => {
    const { id } = c.req.param()
    const project = await projectService.getProject(id)
    if (!project) return c.json({ error: 'Project not found' }, 404)
    return c.json(project)
  })
  .patch('/:id', zValidator('json', updateSchema), async (c) => {
    const { id } = c.req.param()
    const data = c.req.valid('json')
    const project = await projectService.updateProject(id, data)
    return c.json(project)
  })
  .delete('/:id', async (c) => {
    const { id } = c.req.param()
    await projectService.deleteProject(id)
    return c.json({ success: true })
  })

export default route
