"""Application configuration loaded from environment variables."""
import os
from dotenv import load_dotenv

load_dotenv()


class Config:
    # LLM
    DEEPSEEK_API_KEY: str = os.getenv("DEEPSEEK_API_KEY") or os.getenv("API_KEY", "")
    DEEPSEEK_BASE_URL: str = os.getenv("DEEPSEEK_BASE_URL") or os.getenv("BASE_URL", "https://api.deepseek.com")
    MODEL_PROVIDER: str = os.getenv("MODEL_PROVIDER", "OpenAI")
    LLM_MODEL: str = os.getenv("LLM_MODEL", "deepseek-chat")
    REVIEW_MODEL: str = os.getenv("REVIEW_MODEL", "")
    MODEL_REASONING_EFFORT: str = os.getenv("MODEL_REASONING_EFFORT") or ""
    LLM_MAX_TOKENS: int = int(os.getenv("LLM_MAX_TOKENS", "4096"))
    LLM_TEMPERATURE: float = float(os.getenv("LLM_TEMPERATURE", "0.7"))

    # Server
    HOST: str = os.getenv("HOST", "0.0.0.0")
    PORT: int = int(os.getenv("PORT", "8000"))

    # Session
    MAX_HISTORY_LENGTH: int = int(os.getenv("MAX_HISTORY_LENGTH", "20"))
    SESSION_TIMEOUT_SECONDS: int = int(os.getenv("SESSION_TIMEOUT_SECONDS", "1800"))

    # Security
    ALLOWED_DOMAINS: str = os.getenv("ALLOWED_DOMAINS", "*")
    BLOCKED_DOMAINS: str = os.getenv("BLOCKED_DOMAINS", "")
    MAX_ACTIONS_PER_TASK: int = int(os.getenv("MAX_ACTIONS_PER_TASK", "30"))

    @property
    def is_vision_model(self) -> bool:
        """Check if the current model supports vision/image input."""
        vision_keywords = ["omni", "vision", "vl", "gpt-4o", "gpt-4-turbo", "claude", "gemini", "glm-4v"]
        return any(kw in self.LLM_MODEL.lower() for kw in vision_keywords)


config = Config()
