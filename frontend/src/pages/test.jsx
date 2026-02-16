/**
 * Test 페이지 컴포넌트.
 *
 * 이미지 업로드를 통해 상황을 분석하고,
 * AI가 생성한 영어 설명, 질문, 음성(TTS)을 제공하는 페이지이다.
 *
 * + (추가) 모바일 QR 업로드:
 * - PC(Test)에서 QR을 띄우고
 * - 폰(/app/mobile)에서 사진 업로드하면
 * - 백엔드가 WS(/api/ws?roomId=default)로 이벤트를 보내고
 * - Test 페이지가 수신해서 기존과 동일하게 질문 생성/아바타 발화까지 수행
 */

import { useState, useRef, useEffect, useMemo } from "react";
import QRCode from "qrcode";
import "./test.css";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

// 헬퍼 함수
function withTimeout(promise, ms, message) {
  let t;
  const timeout = new Promise((_, reject) => {
    t = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function Test() {
  const [imagePreview, setImagePreview] = useState(null);
  const [question, setQuestion] = useState(null);
  const [audioUrl, setAudioUrl] = useState(null); // GPT 질문 TTS
  const [loading, setLoading] = useState(false);

  const [recording, setRecording] = useState(false);
  const [recordedAudioUrl, setRecordedAudioUrl] = useState(null);
  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);

  const [sessionId, setSessionId] = useState(null);
  const sessionIdRef = useRef(null); // ✅ 추가: 최신 session_id를 항상 보관

  const [recordedBlob, setRecordedBlob] = useState(null);

  const [feedbackResult, setFeedbackResult] = useState(null);
  const [feedbackAudioUrl, setFeedbackAudioUrl] = useState(null);

  const [status, setStatus] = useState("아바타 엔진 대기 중...");
  const [isConnected, setIsConnected] = useState(false);
  const [isSdkReady, setIsSdkReady] = useState(false);

  // ✅ 모바일 QR
  const [showMobileQr, setShowMobileQr] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState(null);

  // (시현용) 단일 룸
  const roomId = "default";

  // ✅ 폰이 접속할 URL (PC에서 프론트를 연 주소 그대로 사용)
  const mobileUrl = useMemo(() => {
    // 1. 현재 접속한 주소가 localhost인 경우를 감지합니다.
    const isLocalhost =
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1";

    // 2. 강제로 주입할 내 PC의 내부 IP를 적어줍니다.
    const myIp = "192.168.50.224"; // 사용자님의 실제 IP
    const port = window.location.port ? `:${window.location.port}` : "";

    // 3. 만약 localhost로 접속했다면 강제로 IP 주소로 바꿔서 QR을 만듭니다.
    const baseUrl = isLocalhost ? `http://${myIp}${port}` : window.location.origin;

    return `${baseUrl}/app/mobile?roomId=${encodeURIComponent(roomId)}`;
  }, []);

  const avatarVideoRef = useRef(null);
  const avatarAudioRef = useRef(null);
  const synthesizerRef = useRef(null);
  const peerConnectionRef = useRef(null);

  /**
   * ✅ 모바일 업로드 이벤트 수신 WS (단 1개만)
   * - 백엔드: ws://<host>:8000/api/ws?roomId=default
   */
  useEffect(() => {
    const wsUrl = `ws://${window.location.hostname}:8000/api/ws?roomId=${roomId}`;
    const ws = new WebSocket(wsUrl);

    ws.onmessage = async (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }

      if (msg.type === "hello") {
        console.log("WS hello:", msg);
        return;
      }

      if (msg.type !== "mobile_image") return;

      try {
        setStatus("📷 폰 사진 수신! 질문 생성 중...");

        const imgUrl = `${API_BASE_URL}/api/mobile/image/${msg.image_id}?t=${Date.now()}`;
        setImagePreview(imgUrl);

        // 1) 서버에 질문 생성 요청(폰 이미지 id 기반)
        const resp = await fetch(
          `${API_BASE_URL}/api/mobile/question/${msg.image_id}`,
          { method: "POST" }
        );
        if (!resp.ok) throw new Error(await resp.text());
        const data = await resp.json();

        // 2) 기존 상태 업데이트
        if (data.question) setQuestion(data.question);

        // ✅ 핵심: session_id는 state + ref에 같이 저장
        const sid = data.session_id || data.sessionId || null;
        if (sid) {
          sessionIdRef.current = sid;
          setSessionId(sid);
        } else {
          console.warn("No session_id from mobile question api:", data);
        }

        if (data.audio) setAudioUrl(`data:audio/mp3;base64,${data.audio}`);

        // 3) 아바타가 말하기 (기존 함수 재사용)
        if (isConnected && data.question?.trim()) {
          setStatus("🗣️ 아바타 발화 중...");
          await speakAvatar(data.question);
          setStatus("✅ 발화 완료");
        } else {
          setStatus("⚠️ 아바타 미연결(Connect 먼저)");
        }
      } catch (e) {
        console.error(e);
        setStatus("❌ 폰 이미지 처리 실패");
      }
    };

    ws.onerror = (e) => console.warn("ws error", e);

    return () => {
      try {
        ws.close();
      } catch {}
    };
  }, [isConnected]);

  /**
   * ✅ QR 생성
   */
  useEffect(() => {
    let alive = true;

    const run = async () => {
      if (!showMobileQr) return;
      try {
        const url = await QRCode.toDataURL(mobileUrl, { margin: 2, width: 220 });
        if (alive) setQrDataUrl(url);
      } catch (e) {
        console.error(e);
      }
    };

    run();
    return () => {
      alive = false;
    };
  }, [showMobileQr, mobileUrl]);

  // SDK Status 조절
  useEffect(() => {
    const timer = setInterval(() => {
      if (window.SpeechSDK?.AvatarSynthesizer) {
        setIsSdkReady(true);
        setStatus("엔진 로드 완료");
        clearInterval(timer);
      }
    }, 300);
    return () => clearInterval(timer);
  }, []);

  // 아바타용 token 생성 시도 (WebRTC 연결 시도)
  const initializeWebRTC = async () => {
    if (!isSdkReady) return;
    setStatus("Azure 인증 및 WebRTC 연결 중...");

    try {
      const tokenResp = await fetch(`${API_BASE_URL}/api/azure/token`);
      if (!tokenResp.ok) throw new Error("get-speech-token failed");
      const { token, region } = await tokenResp.json();

      const iceResp = await fetch(`${API_BASE_URL}/api/azure/ice`);
      if (!iceResp.ok) throw new Error("get-avatar-ice failed");
      const iceRaw = await iceResp.json();

      const iceServers = [
        { urls: iceRaw.Urls, username: iceRaw.Username, credential: iceRaw.Password },
      ];

      const sdk = window.SpeechSDK;
      const speechConfig = sdk.SpeechConfig.fromAuthorizationToken(token, region);
      speechConfig.speechSynthesisVoiceName = "en-US-AvaMultilingualNeural";

      const avatarConfig = new sdk.AvatarConfig("lisa", "casual-sitting");
      const synthesizer = new sdk.AvatarSynthesizer(speechConfig, avatarConfig);
      synthesizerRef.current = synthesizer;

      const pc = new RTCPeerConnection({ iceServers });
      peerConnectionRef.current = pc;
      pc.addTransceiver("video", { direction: "recvonly" });
      pc.addTransceiver("audio", { direction: "recvonly" });

      pc.ontrack = (event) => {
        const stream = event.streams?.[0];
        if (!stream) return;
        if (event.track.kind === "video") avatarVideoRef.current.srcObject = stream;
        if (event.track.kind === "audio") avatarAudioRef.current.srcObject = stream;
      };

      await withTimeout(
        synthesizer.startAvatarAsync(pc),
        20000,
        "startAvatarAsync timeout (20s). ICE/Network/Firewall 가능성 큼"
      );

      try {
        await avatarVideoRef.current?.play?.();
      } catch {}
      try {
        await avatarAudioRef.current?.play?.();
      } catch {}

      setIsConnected(true);
      setStatus("✅ 아바타 연결 완료");
    } catch (err) {
      console.error(err);
      setStatus(`❌ WebRTC 연결 실패: ${err?.message ?? String(err)}`);
    }
  };

  // 이미지 업로드 → GPT 분석 → 질문 TTS
  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImagePreview(URL.createObjectURL(file));
    setQuestion(null);
    setAudioUrl(null);
    setLoading(true);

    const formData = new FormData();
    formData.append("image", file);

    try {
      const response = await fetch(`${API_BASE_URL}/api/question`, {
        method: "POST",
        body: formData,
      });
      const data = await response.json();

      setQuestion(data.question);

      // ✅ 핵심: session_id 저장을 state + ref 같이
      const sid = data.session_id || data.sessionId || null;
      sessionIdRef.current = sid;
      setSessionId(sid);

      if (data.audio) {
        setAudioUrl(`data:audio/mp3;base64,${data.audio}`);
      }

      // 아바타가 질문을 바로 읽게끔
      if (isConnected && typeof data.question === "string" && data.question.trim()) {
        try {
          setStatus("🗣️ 아바타가 질문을 읽는 중...");
          await speakAvatar(data.question);
          setStatus("🎤 질문을 들었습니다. 녹음을 시작하세요.");
        } catch (e) {
          console.warn("Avatar question speak failed:", e);
          setStatus("❌ 질문 발화 실패");
        }
      }
    } catch (err) {
      console.error(err);
      alert("분석 중 오류가 발생했습니다.");
    } finally {
      setLoading(false);
    }
  };

  // ✅ 녹음본 백엔드로 전송 (ref 우선 사용)
  const postFeedback = async (audioBlob) => {
    const sid = sessionIdRef.current || sessionId; // ✅ 최신값 ref 우선

    if (!sid) {
      alert("session_id가 없습니다. 먼저 이미지를 업로드(또는 모바일 사진 업로드)하세요.");
      return;
    }

    const fd = new FormData();
    fd.append("session_id", sid);
    fd.append("audio", audioBlob, "answer.webm");

    const resp = await fetch(`${API_BASE_URL}/api/feedback`, {
      method: "POST",
      body: fd,
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`${resp.status} ${errText}`);
    }

    const data = await resp.json();

    setFeedbackResult(data.feedback);
    if (data.audio) {
      setFeedbackAudioUrl(`data:audio/mp3;base64,${data.audio}`);
    }

    // 아바타가 피드백을 바로 읽게끔
    if (typeof data.tts_text === "string" && data.tts_text.trim()) {
      try {
        await speakAvatar(data.tts_text);
      } catch (e) {
        console.warn("Avatar speakTextAsync failed:", e);
      }
    }
    return data;
  };

  // 아바타 발화 Promise Wrapper
  const speakAvatar = (text) =>
    new Promise((resolve, reject) => {
      const syn = synthesizerRef.current;
      if (!syn) return resolve(false);

      syn.speakTextAsync(
        text,
        () => resolve(true),
        (err) => reject(err)
      );
    });

  // ✅ 녹음 시작 (session_id 없으면 막기)
  const startRecording = async () => {
    const sid = sessionIdRef.current || sessionId;
    if (!sid) {
      alert("먼저 사진 업로드(또는 모바일 사진 업로드)로 질문을 생성하세요.");
      return;
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mediaRecorder = new MediaRecorder(stream);
    recordedChunksRef.current = [];

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) recordedChunksRef.current.push(e.data);
    };

    mediaRecorder.onstop = async () => {
      const blob = new Blob(recordedChunksRef.current, { type: "audio/webm" });
      const url = URL.createObjectURL(blob);

      setRecordedAudioUrl(url);
      setRecordedBlob(blob);

      try {
        await postFeedback(blob);
      } catch (e) {
        console.error(e);
        alert("피드백 처리 중 오류가 발생했습니다.");
      }
    };

    mediaRecorder.start();
    mediaRecorderRef.current = mediaRecorder;
    setRecording(true);
  };

  // 녹음 종료
  const stopRecording = () => {
    mediaRecorderRef.current.stop();
    setRecording(false);
  };

  return (
    <div className="page">
      <nav className="navbar">
        <h2 className="logo">AI Situation Tutor</h2>
        <span className="subtitle">English Learning Helper</span>
      </nav>

      <main className="container">
        {/* 왼쪽: 이미지 업로드 + 미리보기 */}
        <section className="left">
          <div className="upload-card">
            <div className="upload-box">
              <input
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="file-input"
              />
              <p className="upload-icon">📸</p>
              <p className="upload-title">사진을 여기에 드롭하거나 클릭하세요</p>
              <p className="upload-desc">분석하고 싶은 상황의 사진을 올려주세요</p>
            </div>
          </div>

          {/* ✅ (추가) 모바일 QR 연결: 업로드 카드 밑 */}
          <div style={{ marginTop: 12 }}>
            <button
              type="button"
              onClick={() => setShowMobileQr((v) => !v)}
              style={{
                width: "100%",
                padding: "10px 12px",
                borderRadius: 12,
                border: "1px solid #e5e7eb",
                background: "white",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              📱 모바일로 사진 찍기 {showMobileQr ? "닫기" : "열기"}
            </button>

            {showMobileQr && (
              <div
                style={{
                  marginTop: 12,
                  padding: 12,
                  borderRadius: 12,
                  border: "1px solid #e5e7eb",
                  background: "white",
                  textAlign: "center",
                }}
              >
                <p style={{ marginBottom: 8, fontSize: 12, opacity: 0.8 }}>
                  폰 카메라로 QR을 스캔해서 바로 업로드하세요
                </p>

                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt="mobile upload qr"
                    style={{ width: 220, height: 220 }}
                  />
                ) : (
                  <p>QR 생성 중...</p>
                )}

                <p
                  style={{
                    marginTop: 10,
                    fontSize: 12,
                    wordBreak: "break-all",
                    opacity: 0.75,
                  }}
                >
                  {mobileUrl}
                </p>
              </div>
            )}
          </div>

          {imagePreview && (
            <div className="image-card">
              <img src={imagePreview} alt="preview" />
            </div>
          )}
        </section>

        {/* 오른쪽: GPT 질문 + TTS + 녹음 */}
        <section className="right">
          {!loading && !question && !recordedAudioUrl && (
            <div className="empty">
              사진을 업로드하면 질문과 녹음 기능이 활성화됩니다.
            </div>
          )}

          {question && (
            <div className="question-section">
              <h3>❓ Question</h3>
              <p>{question}</p>
            </div>
          )}

          <div className="avatar-view">
            <video ref={avatarVideoRef} autoPlay playsInline />
            <audio ref={avatarAudioRef} autoPlay />
          </div>

          <div className="avatar-connect">
            <button onClick={initializeWebRTC} disabled={isConnected}>
              {isConnected ? "🟢 Avatar Connected" : "🔌 Connect Avatar"}
            </button>
            {status && <p>{status}</p>}
          </div>

          {/* 녹음 버튼 */}
          <div className="record-section">
            <h3>🎤 Record Your Answer</h3>
            {!recording && <button onClick={startRecording}>Start Recording</button>}
            {recording && <button onClick={stopRecording}>Stop Recording</button>}
            {recordedAudioUrl && (
              <div style={{ marginTop: "10px" }}>
                <p>Recorded Audio:</p>
                <audio controls src={recordedAudioUrl} />
              </div>
            )}
          </div>

          {/* 질문 생성 로딩 */}
          {loading && <p>AI가 질문을 생성하고 있습니다...</p>}

          {feedbackResult && (
            <div className="feedback-section" style={{ marginTop: "20px" }}>
              <h3>✅ Feedback</h3>

              {feedbackResult?.scores && (
                <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
                  <span>Fluency: {feedbackResult.scores.fluency}/5</span>
                  <span>Grammar: {feedbackResult.scores.grammar}/5</span>
                  <span>
                    Appropriateness: {feedbackResult.scores.appropriateness}/5
                  </span>
                </div>
              )}

              {Array.isArray(feedbackResult?.feedback_bullets) && (
                <ul style={{ marginTop: "10px" }}>
                  {feedbackResult.feedback_bullets.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              )}

              {feedbackResult?.rewrites?.polite && (
                <div style={{ marginTop: "10px" }}>
                  <h4>💡 Suggested Answer</h4>
                  <p>{feedbackResult.rewrites.polite}</p>
                </div>
              )}

              {feedbackAudioUrl && (
                <div style={{ marginTop: "10px" }}>
                  <audio controls src={feedbackAudioUrl} />
                </div>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

export default Test;
