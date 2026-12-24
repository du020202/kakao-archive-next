# kakao-archive-next

카톡 보관함의 Supabase 전환 화면. 부모 계정으로 로그인해야 열린다. 이 저장소에는 공개 키만 있고 데이터는 없다.

| 파일 | 역할 |
|---|---|
| `index.html` | 기존 화면. 잠금, 저장, 사진 읽기만 Supabase 로 바꿈 |
| `supa-kakao.js` | 로그인, `kakao_` 테이블과 `kakao-media` 버킷 읽기/쓰기 |
| `config.js` | Supabase 주소와 공개 키 |
| `vendor/supabase.js` | supabase-js 브라우저 번들 |
