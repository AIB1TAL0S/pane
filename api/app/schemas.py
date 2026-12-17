from uuid import UUID

from pydantic import BaseModel, Field


class DocumentCreate(BaseModel):
    storage_path: str = Field(min_length=3)
    title: str = Field(min_length=1, max_length=200)
    filename: str = Field(min_length=1, max_length=255)


class DocumentOut(BaseModel):
    id: UUID
    title: str
    filename: str
    status: str
    error: str | None
    page_count: int | None
    chunk_count: int | None
    created_at: str
    role: str
    owner_id: UUID


class ShareRequest(BaseModel):
    email: str = Field(min_length=3)


class ConversationOut(BaseModel):
    id: UUID
    title: str
    created_at: str
    updated_at: str


class MessageOut(BaseModel):
    id: UUID
    role: str
    content: str
    citations: list | None
    created_at: str


class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    conversation_id: UUID | None = None


class Citation(BaseModel):
    n: int
    chunk_id: UUID
    document_id: UUID
    document_title: str
    page: int
    snippet: str
