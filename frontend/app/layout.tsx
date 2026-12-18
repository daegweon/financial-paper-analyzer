import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PaperSignal | 금융 논문 읽기",
  description: "금융 논문을 찾고, 연구 질문과 주요 결과를 원문의 표와 인용 페이지에 맞춰 읽으세요.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ko"><body>{children}</body></html>;
}
