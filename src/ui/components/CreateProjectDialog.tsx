import { Image as ImageIcon, Loader2, Send, User, X } from 'lucide-react'
import logo from 'public/logo.webp'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { client } from '../client'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Card } from './ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { ScrollArea } from './ui/scroll-area'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
  initialData?: {
    id: string
    name: string
    coverImageId?: string | null
  } | null
}

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  images?: { id: string; url: string }[]
  toolCall?: {
    name: string
    arguments: any
  }
}

export function CreateProjectDialog({
  open,
  onOpenChange,
  onSuccess,
  initialData,
}: Props) {
  // If editing an existing project, use the old form logic.
  // The new chat interface is for creating *new* projects.
  const isEditing = !!initialData

  // Form State (for Edit)
  const [name, setName] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)

  // Chat State (for Create)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [inputValue, setInputValue] = useState('')
  const [attachedImages, setAttachedImages] = useState<
    { id: string; url: string; file: File }[]
  >([])
  const [isChatLoading, setIsChatLoading] = useState(false)
  const [isUploadingImage, setIsUploadingImage] = useState(false)
  const [isCreatingProject, setIsCreatingProject] = useState(false)

  const scrollAreaRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (open) {
      if (initialData) {
        setName(initialData.name)
        setPreview(null)
      } else {
        setName('')
        setFile(null)
        setPreview(null)

        // Reset chat
        setMessages([
          {
            role: 'assistant',
            content:
              'Hi! I can help you create a new project and design its categories. What kind of assets are you looking to organize? You can describe them to me, or even upload some example images!',
          },
        ])
        setInputValue('')
        setAttachedImages([])
      }
    }
  }, [open, initialData])

  // Scroll to bottom of chat
  useEffect(() => {
    if (scrollAreaRef.current) {
      const scrollContainer = scrollAreaRef.current.querySelector(
        '[data-radix-scroll-area-viewport]',
      )
      if (scrollContainer) {
        scrollContainer.scrollTop = scrollContainer.scrollHeight
      }
    }
  }, [messages, isChatLoading])

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0]
    if (selected) {
      setFile(selected)
      const url = URL.createObjectURL(selected)
      setPreview(url)
    }
  }

  const handleChatImageAttach = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return

    if (attachedImages.length + files.length > 5) {
      toast.error('You can only attach up to 5 images.')
      return
    }

    setIsUploadingImage(true)
    try {
      for (const f of files) {
        const uploadRes = await client.assets.upload.$post({
          form: { file: f, name: f.name },
        })
        if (!uploadRes.ok) throw new Error('Failed to upload image')
        const asset = await uploadRes.json()

        setAttachedImages((prev) => [
          ...prev,
          {
            id: asset.id,
            url: URL.createObjectURL(f),
            file: f,
          },
        ])
      }
    } catch (error) {
      console.error(error)
      toast.error('Failed to upload image')
    } finally {
      setIsUploadingImage(false)
      // reset file input
      e.target.value = ''
    }
  }

  const removeAttachedImage = (index: number) => {
    setAttachedImages((prev) => prev.filter((_, i) => i !== index))
  }

  const handleSendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault()

    if (!inputValue.trim() && attachedImages.length === 0) return
    if (isChatLoading) return

    const userMessage: ChatMessage = {
      role: 'user',
      content: inputValue,
      images:
        attachedImages.length > 0
          ? attachedImages.map((img) => ({ id: img.id, url: img.url }))
          : undefined,
    }

    const newMessages = [...messages, userMessage]
    setMessages(newMessages)
    setInputValue('')
    setAttachedImages([])
    setIsChatLoading(true)

    try {
      // Prepare messages for API (strip out the local object URLs)
      const apiMessages = newMessages.map((msg) => ({
        role: msg.role,
        content: msg.content,
        imageIds: msg.images?.map((img) => img.id),
      }))

      const res = await client.projects.chat.$post({
        json: { messages: apiMessages },
      })

      if (!res.ok) throw new Error('Failed to get chat response')

      const data = await res.json()

      const assistantMessage: ChatMessage = {
        role: 'assistant',
        content: data.reply || '',
        toolCall: data.toolCall,
      }

      setMessages((prev) => [...prev, assistantMessage])
    } catch (error) {
      console.error(error)
      toast.error('Failed to communicate with AI')
    } finally {
      setIsChatLoading(false)
    }
  }

  const handleAcceptSchema = async (schema: any) => {
    setIsCreatingProject(true)
    try {
      // 1. Create Project
      const createRes = await client.projects.$post({
        json: { name: schema.projectName },
      })
      if (!createRes.ok) throw new Error('Failed to create project')
      const project = await createRes.json()

      // 2. Create Categories
      for (const cat of schema.categories) {
        await client.categories.$post({
          json: {
            name: cat.name,
            description: cat.description || '',
            options: cat.options || [],
            maxCount: 1, // default
            withImage: true,
            projectId: project.id,
            imagePrompt: { text: '', imageIds: [] },
            composeSystemPrompt: { text: '', imageIds: [] },
          },
        })
      }

      toast.success('Project and categories created successfully!')
      onSuccess()
      onOpenChange(false)
    } catch (error) {
      console.error(error)
      toast.error('Failed to create project from schema')
    } finally {
      setIsCreatingProject(false)
    }
  }

  // --- Legacy Edit Form ---
  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim() || !initialData) return

    setIsLoading(true)
    try {
      let coverImageId: string | undefined = undefined

      if (file) {
        const uploadRes = await client.assets.upload.$post({
          form: { file, name: file.name },
        })
        if (!uploadRes.ok) throw new Error('Failed to upload image')
        const asset = await uploadRes.json()
        coverImageId = asset.id
      }

      const updateRes = await client.projects[':id'].$patch({
        param: { id: initialData.id },
        json: { name, coverImageId },
      })
      if (!updateRes.ok) throw new Error('Failed to update project')
      toast.success('Project updated')

      onSuccess()
      onOpenChange(false)
    } catch (error) {
      console.error(error)
      toast.error('Failed to update project')
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={
          isEditing
            ? ''
            : 'max-w-2xl h-[85vh] flex flex-col p-0 overflow-hidden'
        }
      >
        {isEditing ? (
          <>
            <DialogHeader>
              <DialogTitle>Edit Project</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleEditSubmit} className="space-y-6">
              <div className="space-y-2">
                <Label htmlFor="project-name">Project Name</Label>
                <Input
                  id="project-name"
                  placeholder="e.g. Fantasy Assets"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={isLoading}
                  required
                />
              </div>

              <div className="space-y-2">
                <Label>Cover Image (Optional)</Label>
                <div className="flex items-center gap-4">
                  <div
                    className="w-32 h-32 border-2 border-dashed rounded-lg flex items-center justify-center bg-muted/50 overflow-hidden cursor-pointer hover:bg-muted transition-colors relative"
                    onClick={() =>
                      document.getElementById('project-cover')?.click()
                    }
                  >
                    {preview ? (
                      <img
                        src={preview}
                        alt="Preview"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-sm text-muted-foreground">
                        Upload
                      </span>
                    )}
                    <input
                      id="project-cover"
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleFileChange}
                      disabled={isLoading}
                    />
                  </div>
                  <div className="text-sm text-muted-foreground flex-1">
                    Recommend 16:9 ratio image for best appearance.
                  </div>
                </div>
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onOpenChange(false)}
                  disabled={isLoading}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={isLoading || !name.trim()}>
                  {isLoading ? 'Saving...' : 'Save'}
                </Button>
              </DialogFooter>
            </form>
          </>
        ) : (
          <>
            <DialogHeader className="p-6 pb-2 border-b bg-muted/20 shrink-0">
              <DialogTitle>Create New Project</DialogTitle>
              <DialogDescription>
                Chat with the AI to design your project structure and
                categories.
              </DialogDescription>
            </DialogHeader>

            <ScrollArea className="p-6 flex-1 min-h-0" ref={scrollAreaRef}>
              <div className="space-y-6 pb-4">
                {messages.map((msg, idx) => (
                  <div
                    key={idx}
                    className={`flex gap-4 ${msg.role === 'user' ? 'flex-row-reverse' : 'flex-row'}`}
                  >
                    <div
                      className={`shrink-0 h-10 w-10 rounded-full flex items-center justify-center overflow-hidden border ${msg.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted'}`}
                    >
                      {msg.role === 'user' ? (
                        <User className="h-5 w-5" />
                      ) : (
                        <img
                          src={logo}
                          alt="AI"
                          className="h-full w-full object-cover scale-125 bg-blue-300"
                        />
                      )}
                    </div>

                    <div
                      className={`max-w-[80%] space-y-3 ${msg.role === 'user' ? 'items-end' : 'items-start'} flex flex-col`}
                    >
                      {msg.content && (
                        <div
                          className={`px-4 py-2.5 rounded-2xl ${msg.role === 'user' ? 'bg-primary text-primary-foreground rounded-tr-sm' : 'bg-muted rounded-tl-sm text-foreground'}`}
                        >
                          <p className="whitespace-pre-wrap text-sm">
                            {msg.content}
                          </p>
                        </div>
                      )}

                      {msg.images && msg.images.length > 0 && (
                        <div
                          className={`flex flex-wrap gap-2 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                        >
                          {msg.images.map((img, i) => (
                            <div
                              key={i}
                              className="h-20 w-20 rounded-md overflow-hidden border"
                            >
                              <img
                                src={img.url}
                                alt="Attached"
                                className="h-full w-full object-cover"
                              />
                            </div>
                          ))}
                        </div>
                      )}

                      {msg.toolCall &&
                        msg.toolCall.name === 'suggest_project_schema' && (
                          <Card className="p-4 bg-background w-full border-primary/20 shadow-sm">
                            <div className="space-y-4">
                              <div>
                                <h3 className="font-semibold text-lg flex items-center gap-2">
                                  <span className="text-primary">Project:</span>{' '}
                                  {msg.toolCall.arguments.projectName}
                                </h3>
                              </div>

                              <div className="space-y-3">
                                <h4 className="text-sm font-medium text-muted-foreground">
                                  Categories:
                                </h4>
                                {msg.toolCall.arguments.categories?.map(
                                  (cat: any, i: number) => (
                                    <div
                                      key={i}
                                      className="border rounded-md p-3 bg-muted/30"
                                    >
                                      <div className="font-medium text-sm">
                                        {cat.name}
                                      </div>
                                      <div className="text-xs text-muted-foreground mt-1 mb-2">
                                        {cat.description}
                                      </div>
                                      <div className="flex flex-wrap gap-1.5 mt-2">
                                        {cat.options?.map(
                                          (opt: string, j: number) => (
                                            <Badge
                                              key={j}
                                              variant="secondary"
                                              className="text-[10px] px-1.5 py-0 h-5 font-normal"
                                            >
                                              {opt}
                                            </Badge>
                                          ),
                                        )}
                                      </div>
                                    </div>
                                  ),
                                )}
                              </div>

                              <Button
                                className="w-full mt-2"
                                onClick={() =>
                                  handleAcceptSchema(msg.toolCall?.arguments)
                                }
                                disabled={isCreatingProject}
                              >
                                {isCreatingProject ? (
                                  <>
                                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />{' '}
                                    Creating...
                                  </>
                                ) : (
                                  'Create Project with this Schema'
                                )}
                              </Button>
                            </div>
                          </Card>
                        )}
                    </div>
                  </div>
                ))}

                {isChatLoading && (
                  <div className="flex gap-4 flex-row">
                    <div className="shrink-0 h-10 w-10 rounded-full bg-muted flex items-center justify-center overflow-hidden border">
                      <img
                        src={logo}
                        alt="AI"
                        className="h-full w-full object-cover scale-125 bg-blue-300"
                      />
                    </div>
                    <div className="px-4 py-3 rounded-2xl bg-muted rounded-tl-sm flex items-center gap-1">
                      <span
                        className="h-1.5 w-1.5 bg-foreground/50 rounded-full animate-bounce"
                        style={{ animationDelay: '0ms' }}
                      ></span>
                      <span
                        className="h-1.5 w-1.5 bg-foreground/50 rounded-full animate-bounce"
                        style={{ animationDelay: '150ms' }}
                      ></span>
                      <span
                        className="h-1.5 w-1.5 bg-foreground/50 rounded-full animate-bounce"
                        style={{ animationDelay: '300ms' }}
                      ></span>
                    </div>
                  </div>
                )}
              </div>
            </ScrollArea>

            <div className="p-4 border-t bg-background shrink-0">
              {attachedImages.length > 0 && (
                <div className="flex flex-wrap gap-2 mb-3">
                  {attachedImages.map((img, i) => (
                    <div
                      key={i}
                      className="relative h-14 w-14 rounded-md overflow-hidden border group"
                    >
                      <img
                        src={img.url}
                        alt="Attached"
                        className="h-full w-full object-cover"
                      />
                      <button
                        onClick={() => removeAttachedImage(i)}
                        className="absolute top-0.5 right-0.5 bg-black/50 text-white rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                        type="button"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <form
                onSubmit={handleSendMessage}
                className="flex items-end gap-2"
              >
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="shrink-0 rounded-full"
                  onClick={() =>
                    document.getElementById('chat-image-upload')?.click()
                  }
                  disabled={
                    isChatLoading ||
                    isUploadingImage ||
                    attachedImages.length >= 5
                  }
                >
                  {isUploadingImage ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ImageIcon className="h-4 w-4" />
                  )}
                </Button>
                <input
                  id="chat-image-upload"
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={handleChatImageAttach}
                  disabled={
                    isChatLoading ||
                    isUploadingImage ||
                    attachedImages.length >= 5
                  }
                />

                <Input
                  placeholder={
                    attachedImages.length > 0
                      ? 'Add a message about these images...'
                      : 'Describe what you want to extract...'
                  }
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  disabled={isChatLoading || isUploadingImage}
                  className="rounded-full px-4 h-10"
                />

                <Button
                  type="submit"
                  size="icon"
                  className="shrink-0 rounded-full bg-primary"
                  disabled={
                    isChatLoading ||
                    isUploadingImage ||
                    (!inputValue.trim() && attachedImages.length === 0)
                  }
                >
                  <Send className="h-4 w-4" />
                </Button>
              </form>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
