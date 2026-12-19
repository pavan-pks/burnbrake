import logging
import os
from typing import Optional

from dotenv import load_dotenv
from google import genai

load_dotenv()

logger = logging.getLogger("burnbrake.embeddings")
_client: Optional[genai.Client] = None


def _get_client() -> genai.Client:
    global _client
    if _client is None:
        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        if not api_key:
            raise RuntimeError("GEMINI_API_KEY environment variable is not set.")
        _client = genai.Client(api_key=api_key)
    return _client


def get_embedding(text: str) -> list[float]:
    """
    Generate a 768-dimensional embedding using gemini-embedding-001.
    Returns [0.0] * 768 on error so proxy logging never crashes.
    """
    try:
        clean_text = (text or "").strip() or "empty"
        client = _get_client()
        response = client.models.embed_content(
            model="gemini-embedding-001",
            contents=clean_text,
            config={"output_dimensionality": 768},
        )
        values = response.embeddings[0].values
        if len(values) != 768:
            return [0.0] * 768
        return [float(v) for v in values]
    except Exception as exc:
        logger.warning("Embedding lookup failed; degrading to zero vector: %s", exc)
        return [0.0] * 768
