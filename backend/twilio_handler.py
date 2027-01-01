"""Twilio ConversationRelay helpers: tokens, TwiML, and request checks."""

from __future__ import annotations

from twilio.jwt.access_token import AccessToken
from twilio.jwt.access_token.grants import VoiceGrant
from twilio.request_validator import RequestValidator
from twilio.twiml.voice_response import Connect, ConversationRelay, VoiceResponse

import config

WELCOME_GREETING = "Hello? This is Marcus Vance. Who is this?"
SPEECH_HINTS = (
    "Marcus Vance, Blue Harbor, Harbor and Vale, keycard, service door, "
    "camera four, reception, parking lot, black sedan, 23:09, 23:12, 23:24"
)


def public_ws_url(session_id: str) -> str:
    host = config.PUBLIC_HOST.replace("https://", "").replace("http://", "").strip("/")
    return f"wss://{host}/ws/twilio/{session_id}"


def create_voice_token(identity: str) -> str:
    token = AccessToken(
        config.TWILIO_ACCOUNT_SID,
        config.TWILIO_API_KEY_SID,
        config.TWILIO_API_KEY_SECRET,
        identity=identity,
        ttl=3600,
    )
    grant = VoiceGrant(
        outgoing_application_sid=config.TWILIO_TWIML_APP_SID,
        incoming_allow=False,
    )
    token.add_grant(grant)
    return token.to_jwt()


def conversation_relay_twiml(session_id: str) -> str:
    response = VoiceResponse()
    connect = Connect()
    relay = ConversationRelay(
        url=public_ws_url(session_id),
        welcome_greeting=WELCOME_GREETING,
        interruptible="true",
        language="en-US",
        tts_provider="Google",
        voice="en-US-Chirp3-HD-Charon",
        transcription_provider="Deepgram",
        hints=SPEECH_HINTS,
        turn_detection="true",
        ignore_backchannel="true",
        dtmf_detection="true",
    )
    relay.parameter(name="session_id", value=session_id)
    connect.append(relay)
    response.append(connect)
    return str(response)


def validate_twilio_request(url: str, params: dict[str, str], signature: str | None) -> bool:
    if not config.TWILIO_AUTH_TOKEN:
        return False
    if not signature:
        return False
    validator = RequestValidator(config.TWILIO_AUTH_TOKEN)
    return bool(validator.validate(url, params, signature))
