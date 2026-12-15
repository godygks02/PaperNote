<div align="center">

<img src="public/icon.svg" width="96" alt="PaperNote 아이콘" />

# PaperNote

**논문 PDF 읽기 · 색칠 · 무한 캔버스 필기 · 단어장 · Zotero 연동**

논문을 읽으면서 형광펜을 긋고, 여백 걱정 없이 필기하고, 모르는 단어를 바로 찾아 단어장으로 복습하는 앱이에요.
Windows 노트북(S펜·터치)과 Android 태블릿에서 같은 코드로 동작해요.

[![Release](https://img.shields.io/github/v/release/godygks02/PaperNote?label=release)](https://github.com/godygks02/PaperNote/releases/latest)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Android-blue)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

</div>

---

## 📥 다운로드

| 플랫폼 | 파일 | 설명 |
|---|---|---|
| 🪟 **Windows** (10/11, x64) | [**PaperNote-Setup-1.0.5.exe**](https://github.com/godygks02/PaperNote/releases/download/v1.0.5/PaperNote-Setup-1.0.5.exe) | 설치형 데스크톱 앱 (Electron) |
| 🤖 **Android** (7.0 이상, 태블릿 권장) | [**PaperNote-1.0.5.apk**](https://github.com/godygks02/PaperNote/releases/download/v1.0.5/PaperNote-1.0.5.apk) | APK 직접 설치 (Capacitor) |

모든 버전은 [Releases](https://github.com/godygks02/PaperNote/releases) 페이지에서 받을 수 있어요.

### 설치 안내

**Windows**
1. `PaperNote-Setup-1.0.5.exe`를 실행해요.
2. 코드 서명이 없어서 **"Windows의 PC 보호"(SmartScreen)** 경고가 뜰 수 있어요. **추가 정보 → 실행**을 누르면 설치돼요.
3. 설치 경로를 고르고 완료하면 바탕화면에 바로가기가 생겨요.
4. 데이터는 `%APPDATA%\paper-note`에 저장되고, 앱을 업데이트해도 그대로 유지돼요.

**Android**
1. 태블릿에서 `PaperNote-1.0.5.apk`를 내려받아 열어요.
2. "출처를 알 수 없는 앱 설치" 허용을 요청하면 허용해요.
3. Play 스토어 앱이 아니라서 Play 프로텍트 경고가 뜰 수 있어요. **무시하고 설치**를 누르면 돼요.
4. **v1.0.1 이하에서 올릴 때**: 앱 ID가 바뀌어서 이전 앱과 **별도의 앱**으로 설치돼요. 이전 앱의 논문·필기·단어장은 옮겨지지 않으니, 필요한 내용을 확인한 뒤 이전 앱을 삭제하세요.

> 모든 데이터(PDF, 필기, 단어장)는 **기기 안(IndexedDB)** 에만 저장돼요. 서버로 업로드하지 않고, 기기끼리 동기화는 아직 지원하지 않아요.

---

## ✨ 주요 기능

### 📄 PDF 읽기와 색칠
- **텍스트 줄에 맞춘 형광펜**: 글자를 드래그하면 줄 모양에 맞춰 바로 색칠돼요. (⚡ 버튼으로 켜고 끌 수 있어요)
- 색칠한 부분을 탭하면 **색·스타일 변경 또는 삭제**를 할 수 있어요.
- **PDF 다크 모드** (🌙 또는 `D`): 페이지를 어둡게 반전하고 배경과 상단바도 함께 어두워져요. 형광펜 색은 유지하고, 검은 펜 필기는 흰색으로 보여요.
- **상단바·도구함 접기**: 화살표로 접어 넣고 화면을 넓게 쓸 수 있어요. 접은 상태는 다음에 열 때도 유지돼요.
- 마지막으로 읽은 쪽을 기억해서 다음에 그 쪽부터 열어요.

### ✍️ 무한 캔버스 필기
- **펜 / 반투명 마커**: 필압을 반영하는 부드러운 필기 (perfect-freehand).
- **무한 캔버스**: 페이지 밖에 그리면 캔버스가 자동으로 넓어져요. 가장자리의 파란 손잡이로 직접 넓힐 수도 있어요.
- **지우개**: *선* 모드는 닿은 선을 통째로, *영역* 모드는 지나간 부분만 잘라내요. S펜 측면 버튼을 누른 채 그어도 지워져요.
- **도형**: 사각형, 둥근 사각형, 원/타원, 삼각형, 마름모, 선, 화살표, 곡선. 이동·크기 조절·곡률 조절·채우기를 지원해요.
- **포스트잇 쪽지**: 아이콘으로 접었다 펴는 메모지. 안에 글과 그림을 함께 넣을 수 있어요.
- **텍스트 메모**: 원하는 위치에 글 상자를 추가해요.
- **색상 팔레트**: 36색 팔레트와 직접 고른 "내 색"(최대 8개)을 저장해요.

### 📖 단어 검색과 단어장
- 단어를 탭하면 **한국어 뜻과 영영 뜻**을 바로 보여줘요.
- 단어장에 저장하면 **어느 논문 몇 쪽, 어떤 문장**에서 저장했는지 함께 기록돼요. 누르면 그 페이지로 이동해요.
- 이미 있는 단어를 또 저장하면 새로 만들지 않고 **"N번째 몰랐어요"** 로 강조해요.
- **CSV 내보내기**로 Anki 같은 앱에서 쓸 수 있어요.

### 🧠 단어 퀴즈
- 라이트너(Leitner) 박스 방식의 플래시카드 퀴즈.
- 약한 단어 / 자주 틀린 단어 / 전체 / 논문별로 범위를 고를 수 있어요.
- 단어 → 뜻, 뜻 → 단어 양방향 문제를 지원해요.

### 📚 라이브러리와 Zotero
- PDF를 불러와 **폴더**로 정리해요.
- **Zotero 연동**: 설정에 API Key를 넣으면(User ID는 자동으로 찾아줘요) 내 라이브러리·그룹·컬렉션을 검색하고 PDF를 바로 가져와요.
  - Zotero 저장소에 동기화된 PDF만 가져올 수 있어요.
  - 키는 [zotero.org → Settings → Security](https://www.zotero.org/settings/security)에서 만들 수 있어요.

### 🖐 입력과 제스처
- 두 손가락으로 **확대/축소와 이동**. 노트북에서는 `Ctrl + 휠`이나 트랙패드 핀치로 확대해요.
- **🖊 펜 전용 모드**: 손가락은 화면 이동만 하고, 필기는 S펜으로만 해요. (손바닥 오인식 방지)

---

## ⌨️ 도구와 단축키

| 도구 | 키 | 동작 |
|---|:-:|---|
| ⌶ 선택 | `V` | 글자 드래그로 색칠, 단어 탭으로 사전 검색, 색칠 탭으로 편집. 글자 없는 곳을 드래그하면 화면 이동 |
| ✋ 이동 | `H` | 화면 이동 |
| ✎ 펜 | `P` | 필기. ▮ 버튼으로 반투명 마커 |
| 🧽 지우개 | `E` | 선 / 영역 모드, 크기 3단계 |
| 🗒 쪽지 | `N` | 포스트잇 추가. 드래그로 이동, 모서리로 크기 조절 |
| ⬠ 도형 | `S` | 드래그로 그리기 (`Shift`: 정사각형·정원·45°), `Delete`로 삭제 |
| T 텍스트 | `T` | 탭한 위치에 메모 추가 |
| 🌙 다크 모드 | `D` | PDF 페이지 반전, 배경·상단바 어둡게 |

---

## 🛠 직접 빌드하기

**필요한 것**: Node.js 20+ (Windows 앱), Android Studio / JDK 17+ (APK)

```powershell
git clone https://github.com/godygks02/PaperNote.git
cd PaperNote
npm install
```

| 명령 | 설명 |
|---|---|
| `npm run dev` | 브라우저용 개발 서버 (http://localhost:5173) |
| `npm run app` | 빌드 후 Electron 데스크톱 앱으로 실행 |
| `npm run dist:win` | Windows 설치 파일 생성 → `release/` |

> 프로젝트 경로가 길거나 한글이 섞여 있으면 NSIS 빌드가 실패할 수 있어요. 그럴 때는 `subst P: <프로젝트 폴더>`로 짧은 드라이브를 만든 뒤 `P:\`에서 빌드하세요.

**Android APK**
```powershell
npm run build
npx cap sync android
cd android
.\gradlew.bat assembleDebug   # → android/app/build/outputs/apk/debug/app-debug.apk
```
Android Studio에서 `android/` 폴더를 열고 ▶ 버튼으로 태블릿에 바로 설치해도 돼요.

테스트용 PDF는 `test/sample.pdf`에 있어요.

---

## 🧱 기술 스택과 구조

**React 18 · TypeScript · Vite · pdf.js · perfect-freehand · IndexedDB (idb-keyval) · Electron · Capacitor**

```
src/
├─ App.tsx, Library.tsx   # 앱 셸, 라이브러리(폴더), 설정
├─ pdf.ts                 # PDF 로딩, 글자별 박스 모델(드래그를 텍스트 줄에 맞추는 용도)
├─ reader/                # 뷰어(제스처·도구), 페이지 시트(무한 캔버스), 도형, 쪽지, 사전 패널
├─ dict.ts                # 사전 검색과 단어장 로직
├─ Vocab.tsx, Quiz.tsx    # 단어장, 라이트너 퀴즈
├─ zotero.ts              # Zotero Web API v3
└─ db.ts                  # IndexedDB 저장소
electron/                 # 데스크톱 앱 진입점
android/                  # Capacitor Android 프로젝트
```

**사전 데이터 출처**: 한국어 뜻은 Google Translate 공개 엔드포인트(실패하면 MyMemory), 영영 뜻은 [Free Dictionary API](https://dictionaryapi.dev/)를 사용해요. 단어를 검색할 때만 해당 단어가 이 서비스로 전송돼요.

---

## 📝 변경 내역

### v1.0.5
- 상단바와 도구함을 화살표로 접고 펼 수 있는 기능 추가
- 다크 모드에서 시스템 설정과 상관없이 배경과 상단바도 어둡게 바뀌도록 수정
- Android 15 이상: 시스템 상태 표시줄이 앱 상단바를 가리던 문제 수정
- Android: 앱 아이콘을 Windows 아이콘에서 자동으로 만들도록 변경
- PDF를 크게 확대하면 글자와 그림이 흐려지던 문제 수정 (화면에 보이는 부분을 실제 화면 해상도로 다시 그림)

### v1.0.3
- Android: S펜 측면 버튼을 누른 채 화면에 대면(지우개) 앱이 종료되던 문제 수정
- Android: 이전 버전이 설치됐던 기기에서 v1.0.1 APK가 설치되지 않던 문제 수정 (앱 ID를 `com.papernote.reader`로 변경)
- Android: 앱 아이콘을 Windows 버전과 같게 변경

### v1.0.1
- Zotero에서 PDF를 가져올 때 400 오류가 나던 문제 수정 (Zotero가 파일 요청에서 URL에 넣은 API Key를 더 이상 받지 않아 헤더로 전송)

### v1.0.0
- 첫 공개 릴리스 🎉
- Windows 설치 파일과 Android APK 제공

---

## 📄 라이선스

[MIT License](LICENSE)
