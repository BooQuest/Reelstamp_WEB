# 소셜 로그인 프로세스

## 전체 흐름

```
[브라우저] → [소셜 인증(카카오/네이버)] → [인가 코드] → [액세스 토큰] → [Next.js Server Action] → [Spring API] → [httpOnly 쿠키]
```

## 1. 카카오 로그인 플로우

### 1.1. REST OAuth 로그인 요청
- **로그인 시작**: `app/login/LoginClient.tsx`에서 내부 Route(`app/api/auth/kakao-authorize/route.ts`)로 이동.
- **인가 페이지 이동**: 내부 Route가 `KAKAO_REST_API_KEY`로 `https://kauth.kakao.com/oauth/authorize` URL을 생성해 카카오 계정 로그인 페이지로 리다이렉트.

### 1.2. 토큰 교환 및 로그인 처리
- **인가 코드 수신**: 리다이렉트된 URL에서 `code` 추출.
- **액세스 토큰 교환**: 내부 API Route(`app/api/auth/kakao-token/route.ts`)를 통해 `https://kauth.kakao.com/oauth/token` 호출.
- **로그인 처리**: 발급받은 토큰으로 `loginWithSocialAction(token, 'KAKAO')` 호출.

### 1.3. 기존 회원의 이메일 추가 동의

카카오 디벨로퍼스에서 `account_email`을 필수 동의로 설정하고 카카오계정으로 정보 수집 후 제공을 활성화합니다. 웹은 로그인 또는 세션 복원 응답의 `kakaoEmailRequired`가 참인 경우 **카카오로 이메일 확인하기**를 표시합니다. 이 화면의 하단 메뉴에는 고객센터와 로그아웃이 표시됩니다.

웹은 같은 출처의 `POST /api/auth/kakao-email/start`에서 서버가 생성한 PKCE 검증 값을 10분 동안 거래별 HttpOnly 쿠키에 넣습니다. 백엔드가 카카오 인가 코드를 교환한 뒤 웹의 `/account/kakao-email/callback`에 일회성 결과를 전달합니다. 콜백은 해당 거래의 쿠키와 현재 회원의 세션으로 백엔드에 완료를 요청하고 쿼리에서 인증 코드를 제거한 뒤 원래 화면으로 이동합니다. 기존 카카오 회원번호가 일치하고 이메일이 유효하며 인증된 경우에만 백엔드가 회원의 빈 이메일을 저장합니다.

개발 환경에서 카카오 앱 설정과 백엔드의 웹 콜백 허용 출처를 확인합니다. 앱·웹의 카카오 키는 같은 카카오 디벨로퍼스 앱에서 발급된 값을 사용합니다. 인증을 취소하거나 다른 카카오계정을 선택했을 때 원래 화면에서 다시 시도할 수 있는지 확인합니다.

## 2. 네이버 로그인 플로우 (OAuth 2.0 직접 구현)

### 2.1. 인가 페이지 리다이렉트
- **로그인 시작**: `https://nid.naver.com/oauth2.0/authorize`로 이동.
- **파라미터**: `client_id`, `redirect_uri`, `state`, `response_type=code`.

### 2.2. 토큰 교환 및 로그인 처리
- **인가 코드 수신**: 리다이렉트된 URL에서 `code`와 `state` 추출.
- **액세스 토큰 교환**: 보안을 위해 내부 API Route(`app/api/auth/naver-token/route.ts`)를 통해 `https://nid.naver.com/oauth2.0/token` 호출.
- **로그인 처리**: 발급받은 토큰으로 `loginWithSocialAction(token, 'NAVER')` 호출.

### 설정에서 다른 소셜 계정으로 로그인

Google, 카카오, 네이버 회원은 설정 → 계정 관리의 로그아웃 바로 위에서 같은 소셜의 다른 계정으로 로그인할 수 있습니다. 카카오 이메일 확인 화면에서도 다른 카카오계정으로 로그인할 수 있습니다. 선택한 계정의 인증이 완료되면 내 정보로 돌아가며, 카카오 회원의 이메일이 여전히 필요하면 그 회원의 확인 화면이 열립니다. 같은 계정을 고르거나 인증을 취소하면 전환을 시작한 화면으로 돌아갑니다.

웹은 기존 제공자 키와 `/login` 복귀 주소를 사용합니다. 전환 요청에만 Google·카카오 계정 선택 또는 네이버 재인증을 요청합니다. 콜백은 공급자 코드와 시작한 회원의 세션이 확인되면 새 로그인 쿠키를 저장합니다. 같은 브라우저의 다른 탭은 내 정보로 이동해 전환된 계정 데이터를 불러옵니다. Web Locks를 지원하는 브라우저에서 전환 완료와 로그아웃을 순서대로 처리합니다. 로그인 쿠키는 전환 후 세션별 이름을 사용해 이전 요청의 늦은 갱신과 충돌을 방지합니다.

DEV에서는 각 제공자의 서로 다른 테스트 계정으로 A → B → A를 확인합니다. Apple DEV는 Apple 인증 페이지 진입까지 확인했으며, 실제 두 계정 사이의 전환 검증이 완료되면 해당 환경의 전환 버튼을 검토합니다.

## 3. 공통 처리 아키텍처

### 3.1. 통합 Server Action (`app/actions/auth.ts`)
`loginWithSocialAction(accessToken, provider)` 함수가 모든 소셜 로그인을 통합 처리합니다.

1. **Spring API 호출**: `POST /api/auth/login`에 토큰과 제공자 정보 전송.
2. **쿠키 저장**: 응답으로 받은 `accessToken`, `refreshToken`을 httpOnly 쿠키에 저장.
3. **상태 반환**: 로그인 성공 여부와 사용자 정보(`userInfo`) 반환.

### 3.2. 전역 상태 관리 (`AuthProvider`)
- 로그인 성공 시 반환된 `userInfo`를 `AuthContext`에 저장하여 앱 전체에서 참조 가능하게 합니다.

## 4. 환경 변수 설정 (`.env.local`)

```env
# 카카오
KAKAO_REST_API_KEY=...
# 카카오 Client Secret 기능을 켰다면 필요
KAKAO_CLIENT_SECRET=...

# 네이버
NEXT_PUBLIC_NAVER_CLIENT_ID=...
NAVER_CLIENT_SECRET=...
```

**주의**: `KAKAO_REST_API_KEY`, `KAKAO_CLIENT_SECRET`, `NAVER_CLIENT_SECRET`은 서버 사이드 전용이므로 `NEXT_PUBLIC_` 접두사를 붙이지 않습니다.

### 6. 사용자 정보 출력

```typescript
if (result.userInfo) {
  console.log('사용자 정보:', result.userInfo);
}
```

**위치**: `app/login/page.tsx` - `processLogin()`

## 주요 파일

- **`app/login/LoginClient.tsx`**: 클라이언트 사이드 로그인 UI 및 소셜 로그인 시작 처리
- **`app/api/auth/kakao-authorize/route.ts`**: 카카오 REST OAuth 인가 URL 생성
- **`app/api/auth/kakao-token/route.ts`**: 카카오 인가 코드를 액세스 토큰으로 교환
- **`app/actions/auth.ts`**: Server Action - Spring API 호출 및 httpOnly 쿠키 저장
- **`app/lib/api/server-client.ts`**: 서버 사이드 API 클라이언트 - 쿠키에서 토큰 자동 추출

## 환경 변수

- **`KAKAO_REST_API_KEY`**: 필수 (없으면 카카오 로그인 시작/토큰 교환 실패)
- **`KAKAO_CLIENT_SECRET`**: 카카오 Client Secret 기능을 켠 경우 필수

## 보안 특징

- **httpOnly 쿠키**: JavaScript 접근 불가 (XSS 방어)
- **secure 옵션**: 프로덕션에서 HTTPS만 전송
- **sameSite: 'lax'**: CSRF 방어
- **서버 사이드 처리**: 토큰이 클라이언트에 노출되지 않음
