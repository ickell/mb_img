from __future__ import annotations

import time
from uuid import uuid4
from typing import Dict, Set

from fastapi import APIRouter, UploadFile, File, Form, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import Response

from app.services.vision_coach.question import generate_question

router = APIRouter()

# roomId -> websocket clients
ROOMS: Dict[str, Set[WebSocket]] = {}

# image_id -> {bytes, mime, created_at}
IMAGE_STORE: Dict[str, dict] = {}


@router.websocket("/ws")
async def ws_endpoint(ws: WebSocket, roomId: str = "default"):
    """
    PC(/app/test)가 연결할 WebSocket: /api/ws?roomId=default
    """
    await ws.accept()
    ROOMS.setdefault(roomId, set()).add(ws)

    # 연결 확인용 메시지
    try:
        await ws.send_json({"type": "hello", "roomId": roomId})
    except Exception:
        pass

    try:
        # ✅ 클라이언트가 아무것도 안 보내도 연결 유지
        while True:
            await ws.receive()
    except WebSocketDisconnect:
        pass
    finally:
        ROOMS.get(roomId, set()).discard(ws)


@router.post("/mobile/image")
async def mobile_upload_image(
    roomId: str = Form("default"),
    image: UploadFile = File(...),
):
    """
    모바일에서 업로드: /api/mobile/image
    업로드되면 같은 roomId에 연결된 PC들에게 mobile_image 이벤트 broadcast
    """
    img_bytes = await image.read()
    mime = image.content_type or "image/jpeg"

    image_id = str(uuid4())
    IMAGE_STORE[image_id] = {"bytes": img_bytes, "mime": mime, "created_at": time.time()}

    # broadcast
    dead = []
    for client in ROOMS.get(roomId, set()):
        try:
            await client.send_json({"type": "mobile_image", "roomId": roomId, "image_id": image_id})
        except Exception:
            dead.append(client)
    for d in dead:
        ROOMS.get(roomId, set()).discard(d)

    return {"ok": True, "roomId": roomId, "image_id": image_id}


@router.get("/mobile/image/{image_id}")
async def mobile_get_image(image_id: str):
    """
    PC에서 미리보기로 이미지 가져오기: /api/mobile/image/{image_id}
    """
    item = IMAGE_STORE.get(image_id)
    if not item:
        raise HTTPException(status_code=404, detail="image_id not found")
    return Response(content=item["bytes"], media_type=item["mime"])


@router.post("/mobile/question/{image_id}")
async def mobile_question(image_id: str):
    """
    폰 업로드 이미지로 기존과 동일하게 질문 생성: /api/mobile/question/{image_id}
    생성 결과는 /api/question과 유사하게 반환
    """
    item = IMAGE_STORE.get(image_id)
    if not item:
        raise HTTPException(status_code=404, detail="image_id not found")

    result = generate_question(item["bytes"], mime=item["mime"])

    # 기존 feedback 흐름 재사용 위해 session_id 생성 + SESSION_STORE 등록
    session_id = str(uuid4())
    from app.routers.vision_coach_router import SESSION_STORE  # local import

    SESSION_STORE[session_id] = {
        "created_at": time.time(),
        "scene_summary": result.get("description"),
        "question": result.get("question"),
    }

    result["session_id"] = session_id
    return result
