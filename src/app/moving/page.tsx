import { redirect } from "next/navigation";

// 옛 기록 옮기기 화면. 기록은 마이그레이션(0027)이 경험 항목으로 옮겼으므로 경험 기록으로 보낸다.
// 옮기기 액션(move-actions)을 부르지 않아야 그 서버 액션이 공개 끝점으로 남지 않는다. 이 파일은 Task 13에서 지운다
export default function MovingPage() {
  redirect("/records");
}
