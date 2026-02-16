import os
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv
from fastapi import FastAPI
from openai import OpenAI

from app.routers.vision_coach_router import router as vc_router
from app.routers.azure_auth import router as az_router

# ✅ 추가: 모바일 업로드 + WebSocket 브릿지 라우터
from app.routers.mobile_bridge import router as mobile_router

load_dotenv()
assert os.getenv("OPENAI_API_KEY"), "OPENAI_API_KEY is missing"

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"
        #"http://127.0.0.1:5173",
        #"http://localhost:5173",
        # ✅ (선택) 폰에서 PC IP로 프론트 접속할 때도 허용하려면 아래처럼 추가 가능
        # "http://10.250.203.134:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(vc_router, prefix="/api")
app.include_router(az_router, prefix="/api")

# ✅ 추가: /api/ws + /api/mobile/* 활성화
app.include_router(mobile_router, prefix="/api")


if os.getenv("PRINT_MODELS") == "1":
    client = OpenAI(api_key=os.getenv("OPENAI_API_KEY"))
    models = client.models.list()
    for m in models.data:
        print(m.id)


# uvicorn app.main:app --reload --port 8000
