# 설정 파일

기관 설정을 파일 하나로 내보내고, 다른 기관이 가져다 쓸 수 있습니다. **기관 관리 → 기관 설정 → 설정 묶음·파일**에서 합니다. 처음 설치할 때 고르는 시설 유형도 같은 형식입니다.

## 들어가는 것과 빠지는 것

| 들어감 | 들어가지 않음 |
| --- | --- |
| 쓰는 메뉴, 직위 이름, 숨긴 문서 종류, 근무시간, 근무조, 주간 한도 | 기관 이름, 로고, 직인, 공문에 적을 주소·연락처, 대표색, 문서번호 앞머리 |
| 문서번호 모양과 자릿수, 본인 전결 사용 여부 | 기관장, 기본 결재선, 공문 대장 담당자로 지정한 사람 |
| 고른 결재 양식, 부서 이름(선택) | 직원별 근무시간, 교대 직원, 근무표, 쉬는 날, 연차 기준, 휴가 공개 여부, 직원 이름, 이메일, 문서, 예산, 근태 등 모든 업무 자료 |

양식의 결재자는 사람 대신 `head`(기관장), `manager`(결재 관리자), `finance`(회계 담당) 자리로 저장됩니다. 가져오는 기관에서 그 자리에 맞는 직원을 고릅니다.

## 가져올 때

- 바뀌는 내용을 먼저 보여 주고, **적용**을 눌러야 저장합니다.
- 설정, 부서, 양식 가운데 필요한 것만 고를 수 있습니다.
- 이름이 같은 직위, 근무조, 부서, 양식은 건너뜁니다. 있던 것을 지우거나 덮어쓰지 않습니다.
- 가져온 양식도 직접 만든 양식과 똑같이 검사합니다.

## 공유하기 전에

**양식 본문을 열어 보세요.** 기관 이름, 사람 이름, 전화번호를 본문에 적어 두었다면 그대로 파일에 들어갑니다. 지우고 다시 내보내세요.

공유할 만한 양식이 있으면 저장소의 이슈나 PR로 보내 주세요. [기여 안내](../CONTRIBUTING.md)

## 형식

UTF-8 JSON이며 150,000자, 양식 12개, 부서 20개까지입니다. 내보낸 파일에는 만든 시각(`exportedAt`)과 버전(`appVersion`)도 들어갑니다. 이 둘과 아래 항목 말고 다른 항목이 있으면 거절합니다.

```json
{
  "format": "bokjion-office-settings",
  "formatVersion": 1,
  "label": "소규모 이용시설",
  "facilityType": "small-day",
  "settings": {
    "modules": { "budget": false, "accounting": false, "performance": false, "hr": true },
    "positions": ["시설장", "사회복지사"],
    "docNumber": { "style": "plain", "digits": 6 },
    "hiddenKinds": ["업무 협조"],
    "workHours": { "start": "09:00", "end": "18:00", "breakMinutes": 60 },
    "shifts": [{ "id": "night", "name": "야간", "start": "18:00", "end": "09:00", "breakMinutes": 420 }],
    "workLimit": { "on": true, "hours": 52, "warnHours": 4 },
    "leaveTypes": [{ "id": "sick", "name": "병가", "pay": "", "limitDays": 0, "note": "" }],
    "approval": { "selfFinal": true }
  },
  "departments": ["운영지원팀"],
  "templates": [
    {
      "name": "물품 구입 요청서",
      "kind": "일반 기안",
      "title": "물품 구입 요청",
      "body": "사야 하는 물품과 까닭을 적습니다.",
      "fields": [{ "label": "품명", "type": "text", "required": true, "options": [] }],
      "allowedRoles": [],
      "approverSlots": ["head"]
    }
  ]
}
```

입력 항목의 `type`은 `text`, `long`, `date`, `number`, `select`입니다. `select`만 `options`를 2~12개 적습니다.
