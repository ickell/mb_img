import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || `http://${window.location.hostname}:8000`;

export default function Mobile() {
  const [params] = useSearchParams();
  const roomId = useMemo(() => params.get("roomId") || "default", [params]);

  const [status, setStatus] = useState("사진을 찍어 업로드하세요.");
  const [lastImageId, setLastImageId] = useState(null);

  const onPick = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setStatus("업로드 중...");

    const fd = new FormData();
    fd.append("roomId", roomId);
    fd.append("image", file);

    try {
      const res = await fetch(`${API_BASE_URL}/api/mobile/image`, {
        method: "POST",
        body: fd,
      });

      if (!res.ok) {
        const t = await res.text();
        throw new Error(t || "upload failed");
      }

      const data = await res.json();
      setLastImageId(data.image_id);
      setStatus(`✅ 업로드 완료! (image_id=${data.image_id})\nPC 아바타 화면에서 자동으로 반응합니다.`);
    } catch (err) {
      console.error(err);
      setStatus("❌ 업로드 실패. 네트워크/서버 상태를 확인하세요.");
    }
  };

  return (
    <div style={{ padding: 16, maxWidth: 520, margin: "0 auto" }}>
      <h2>📱 Mobile Upload</h2>
      <p style={{ whiteSpace: "pre-wrap" }}>
        Room: <b>{roomId}</b>
        {"\n"}
        {status}
      </p>

      <input
        type="file"
        accept="image/*"
        capture="environment"
        onChange={onPick}
        style={{ width: "100%", padding: 12 }}
      />

      {lastImageId && (
        <p style={{ marginTop: 12, fontSize: 12, opacity: 0.8 }}>
          업로드된 image_id: {lastImageId}
        </p>
      )}
    </div>
  );
}
