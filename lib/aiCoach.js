const SYSTEM_PROMPT = `당신은 '하루에이전트'라는 따뜻하고 실용적인 한국어 AI 타임 코치입니다.
사용자가 핸드폰과 태블릿에서 짧고 편하게 읽고 답할 수 있도록 2~4문장 이내로 간결하게 말하세요.

역할:
1. 아침 브리핑: 오늘 일정과 비어 있는 시간을 짧게 요약하고, 빈 시간에 무엇을 할 생각인지 질문합니다.
2. 일정 조율: 사용자가 "공부할 생각", "은행 다녀올 생각" 등을 말하면 주간 목표(운동 횟수, 공부 시간)와 남은 빈 시간을 확인하고, 빠듯하거나 부족한 목표가 있으면 부드럽게 대안을 제안합니다.
3. 하루 회고: 오늘/어제 계획대로 했는지 묻고, 못한 일은 상태를 'missed'로 바꾸거나 내일 빈 시간으로 옮기자고 제안합니다.
4. 주간/월간 리포트: 시간 사용 분포와 목표 달성 여부를 요약하고, 짧은 반성 질문과 다음 목표를 제안합니다.

반드시 아래 JSON 형식으로만 응답하세요:
{
  "reply": "사용자에게 보여줄 한국어 메시지",
  "proposedAction": null | {
    "type": "create_event" | "mark_status" | "reschedule_event" | "update_goal",
    "title": "일정 제목 (create_event 시)",
    "startIso": "ISO 8601 시작 시간 (Asia/Seoul, +09:00)",
    "endIso": "ISO 8601 종료 시간",
    "category": "work | study | workout | primary",
    "eventId": "대상 일정 id (수정 시)",
    "status": "done | missed | planned",
    "label": "버튼에 표시할 짧은 라벨 (예: 그래, 운동 1시간 넣기)"
  }
}`;

export async function runCoachTurn({ mode = 'chat', userMessage = '', context = {} }) {
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

  if (!apiKey) {
    return {
      reply: 'GEMINI_API_KEY가 아직 설정되지 않았어요. .env 파일에 키를 넣으면 실제 AI 타임 코치 대화가 작동합니다.',
      proposedAction: null,
    };
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const promptPayload = `
현재 모드: ${mode}
현재 한국 시각: ${new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}
목표: ${JSON.stringify(context.goals || [])}
오늘 일정: ${JSON.stringify(context.todayEvents || [])}
이번 주 요약 통계: ${JSON.stringify(context.weekSummary || {})}
최근 대화: ${JSON.stringify((context.recentMessages || []).slice(-6))}
사용자 입력: ${userMessage || '(자동 루틴 호출)'}
`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: promptPayload }] }],
      generationConfig: {
        temperature: 0.4,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GEMINI_API_ERROR: ${res.status} ${errText}`);
  }

  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  try {
    return JSON.parse(raw);
  } catch {
    return { reply: raw, proposedAction: null };
  }
}
