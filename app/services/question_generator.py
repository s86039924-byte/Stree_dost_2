"""Question generation via GPT with strict validation and fallbacks."""
from __future__ import annotations

import json
import logging

from .fallbacks import FALLBACK_QUESTIONS
from .validators import is_valid_question
from .openai_client import chat_text
from .generic_questions import get_generic_domain_question

logger = logging.getLogger(__name__)

SYSTEM_PROMPT_QUESTION = """
You ask ONE short question to fill exactly ONE slot.

Rules:
- Max 20 words, single question mark.
- Do NOT ask if the user_text or filled_slots already deny this slot.
- Use ONLY the provided user_text, causes, and filled_slots. Never invent new facts.
- Never ask about apps, games, friends, or reels unless they are explicitly mentioned in user_text or filled_slots.
- No therapy/counseling tone.
- Use provided context to stay personal.
- If the slot should be skipped, return an empty string.
Return ONLY the question text (no quotes).
"""


def generate_question(
    domain: str,
    slot: str,
    excerpt: str | None = None,
    context: dict | None = None,
) -> str | None:
    """Generate a slot-specific question with validation and fallback."""
    if domain not in FALLBACK_QUESTIONS or slot not in FALLBACK_QUESTIONS[domain]:
        return "Can you share one quick detail about this?"

    payload = {
        "domain": domain,
        "slot": slot,
        "context": excerpt or "",
        "session_context": context or {},
    }

    for attempt in (1, 2):
        try:
            resp = chat_text(
                model="gpt-5-mini",
                system=SYSTEM_PROMPT_QUESTION,
                user=json.dumps(payload, ensure_ascii=False),
            )
            question = (resp.choices[0].message.content or "").strip()
            if not question:
                return None
            question = " ".join(question.split())

            if is_valid_question(question):
                return question

            logger.warning("Invalid question (attempt %s): %s", attempt, question)
        except Exception as exc:  # pragma: no cover - safety
            logger.exception("generate_question error: %s", exc)
            break

    return FALLBACK_QUESTIONS[domain][slot]


__all__ = ["generate_question", "get_generic_domain_question"]
