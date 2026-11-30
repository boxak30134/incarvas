# REQ: PPTX 한글 폰트 정규화 및 VLM 레이아웃 기하학 보정기

## 1. 목적
- InCarvas의 VLM 스케치-to-PPTX 파이프라인에서 발생하는 두 가지 출력 결함을 해결한다.
  1. **한글 두부 현상(`[?]`)**: 태블릿·모바일·PC PowerPoint 뷰어에서 미설치 웹폰트(`Pretendard` 등) 참조로 인해 한글이 `[?]` 박스로 깨지는 문제.
  2. **기하학 비정렬 출력**: 손스케치 기반 VLM 출력의 미세하게 기울어진 직선(`line`)과 들쭉날쭉한 병렬 카드의 Y좌표·높이·간격이 그대로 PPTX에 출력되는 문제.

## 2. 변경 계획
1. **한글 폰트 정규화 (`src/services/exportService.ts`)**
   - `pptxgenjs`의 모든 `addText`(텍스트 박스·도형 내 텍스트·텍스트 런), `addTable` 셀, 슬라이드 기본 스타일에서 `fontFace`를 `'Malgun Gothic'`으로 강제 통일하고 `lang: 'ko-KR'`을 명시한다.
   - `line` 도형 내보내기 시 `h = 0`(완전 수평선) 또는 `w = 0`(완전 수직선)이 `Math.max(0.15, ...)` 클램핑으로 왜곡되지 않도록 분기한다.
2. **레이아웃 기하학 보정기 (`src/utils/layoutSanitizer.ts` 신규)**
   - `sanitizeSlideLayout(elements)` 함수를 구현해 `parseDesignPatchFromResponse`(VLM 출력 파싱 직후)와 `exportDeckToPptx`(PPTX 렌더링 직전) 양쪽에서 적용한다.
   - **수평/수직선 스냅(Angle Snap)**: `line` 요소의 기울기가 5° 이내이거나 `h < 0.15in`(14.4px)이면 `h = 0` 수평선으로, `w < 0.15in`(14.4px)이면 `w = 0` 수직선으로 보정한다.
   - **카드/행 정렬(Row & Column Snap)**: Y좌표가 `0.2in`(19.2px) 이내로 유사한 병렬 카드/도형 행(`2개 이상`)을 그룹화해 동일한 `y`와 동일한 `h`로 맞추고, 좌우 여백과 카드 간 간격(`gap`)을 균등 배분한다.
   - **네이티브 기본 도형 강제**: 모든 도형은 표준 PPTX `ShapeType`(`rect`, `roundRect`, `ellipse`, `triangle`, `rightArrow`, `line`)으로만 매핑한다.
3. **VLM 시스템 프롬프트 제약 추가 (`src/services/aiService.ts`)**
   - `buildSystemInstruction`에 "모든 선(`line`)은 완전한 수평/수직 직교 좌표를 사용하고, 병렬 카드들의 Y좌표와 높이를 동일하게 맞출 것"이라는 제약을 추가한다.
