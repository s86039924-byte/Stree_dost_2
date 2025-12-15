"""Generate stress popups via GPT with strict validation."""
from __future__ import annotations

import json
import logging

from pydantic import ValidationError

from .popup_schemas import Popup
from .popup_validator import validate_popup_message
from .openai_client import chat_json

logger = logging.getLogger(__name__)

SYSTEM_PROMPT_POPUPS = """
You generate pop-ups during a test for Indian JEE/NEET students.

Return STRICT JSON only:
{"popups":[{"type":"distraction","message":"...","ttl":8000}]}

Allowed types ONLY:
distraction, self_doubt, panic, pressure, motivation

Hard limits (must follow):
- Generate popups how much you can but remember this is for India student.
- message must be EXACTLY 2 lines using \\n.
- Total message length <= 160 characters.
- Each line <= 80 characters.
- Use simple English; Hinglish allowed sometimes.
- Use max 1 emoji total (at end of line 1 or line 2).
- Do NOT add explanations like “that is sarcasm”.
- Do NOT repeat the same message.
-use emoticons like 🙂, 😔, 😟, 😢, 😠, 😤, 😩, 😖, 😣, 😞, 😓, 😥, 😰, 😨, 😱, 😳, 🙁, ☹️

Personalization:
- Use ONLY given stress_profile text (you may paraphrase lightly).
- Do NOT invent new apps, names, marks, threats, or events.

Dramatic style (only if data exists):
- If family_pressure.family_member mentions mom/mother/dad/father/brother/parents/family:
  you MAY format like: "Mom: ...\\n..."
- If distractions.friend_name OR social_comparison.comparison_person exists:
  you MAY format like: "<FriendName>: ...\\n..."
  If name is generic ("friends"), use "Friend:".

TTL:
- ttl between 10000 and 14000.
"""


def normalize_two_lines(msg: str, max_total: int = 160, max_line: int = 80) -> str:
    msg = (msg or "").strip()
    lines = [ln.strip() for ln in msg.split("\n") if ln.strip()]

    if len(lines) < 2:
        cleaned = msg.replace("?", ".").replace("!", ".")
        parts = [p.strip() for p in cleaned.split(".") if p.strip()]
        if len(parts) >= 2:
            lines = [parts[0], parts[1]]
        else:
            words = msg.split()
            if len(words) >= 6:
                mid = max(3, min(len(words) // 2, len(words) - 3))
                lines = [" ".join(words[:mid]), " ".join(words[mid:])]
            else:
                lines = [msg, msg]

    line1, line2 = lines[0], lines[1]
    line1 = line1[:max_line].rstrip()
    line2 = line2[:max_line].rstrip()

    joined = f"{line1}\n{line2}"
    if len(joined) > max_total:
        overflow = len(joined) - max_total
        if overflow > 0:
            line2 = line2[: max(0, len(line2) - overflow)].rstrip()
        joined = f"{line1}\n{line2}"
        if len(joined) > max_total:
            overflow = len(joined) - max_total
            line1 = line1[: max(0, len(line1) - overflow)].rstrip()
            joined = f"{line1}\n{line2}"

    return joined


def generate_popups(stress_profile: dict, emotion_signals: list[str] | None = None) -> list[dict]:
    if not stress_profile:
        return []

    payload = {
        "stress_profile": stress_profile,
        "emotion_signals": emotion_signals or [],
    }

    for attempt in (1, 2):
        try:
            response = chat_json(
                model="gpt-5-mini",
                system=SYSTEM_PROMPT_POPUPS,
                user=json.dumps(payload, ensure_ascii=False),
            )

            raw = (response.choices[0].message.content or "").strip()
            logger.info("POPUP_RAW attempt=%s raw=%s", attempt, raw)

            data = json.loads(raw)
            popups = data.get("popups") or []

            valid_popups: list[dict] = []
            seen: set[tuple[str, str]] = set()

            for popup in popups:
                if not isinstance(popup, dict):
                    continue
                popup["message"] = normalize_two_lines(popup.get("message", ""))
                popup["ttl"] = int(popup.get("ttl", 12000))
                popup["ttl"] = max(10000, min(14000, popup["ttl"]))

                try:
                    validated = Popup.model_validate(popup)
                except ValidationError as e:
                    logger.warning("POPUP_SCHEMA_FAIL popup=%s err=%s", popup, e)
                    continue

                key = (validated.type, validated.message.strip())
                if key in seen:
                    continue
                seen.add(key)

                if validate_popup_message(validated.message, stress_profile):
                    valid_popups.append(validated.model_dump())

            if valid_popups:
                logger.info("POPUP_OK count=%s", len(valid_popups))
                return valid_popups

            logger.warning("POPUP_EMPTY_AFTER_VALIDATION attempt=%s", attempt)

        except (json.JSONDecodeError, ValidationError) as exc:
            logger.error("POPUP_PARSE_FAIL attempt=%s err=%s", attempt, exc)

        except Exception as exc:
            logger.exception("POPUP_CALL_FAIL attempt=%s err=%s", attempt, exc)
            break

    if emotion_signals:
        fallback_type = emotion_signals[0]
        return [
            {
                "type": fallback_type,
                "message": "Everything feels heavy right now.\nYou are not weak for feeling this way 😔",
                "ttl": 12000,
            }
        ]

    return []



__all__ = ["generate_popups"]
