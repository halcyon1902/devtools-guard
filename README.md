# DevToolsGuard

Thư viện JavaScript thuần (zero-dependency) hỗ trợ **phát hiện mở DevTools / Console**, **bảo vệ toàn vẹn DOM**, và **hạn chế thao tác can thiệp phía client**.

> **Lưu ý bảo mật:** Mọi cơ chế phía client chỉ mang tính **cảnh báo và làm khó can thiệp (deterrent)**. Thư viện này **không** thay thế việc xác thực, kiểm tra phân quyền, và bảo vệ dữ liệu ở phía server.

## Tính năng chính

- **Phát hiện DevTools đa tầng (D1–D12)**:
  - `D1` Debugger timing trap *(tùy chọn, mặc định tắt)*
  - `D2` Window size delta *(tùy chọn, mặc định tắt để tránh false positive khi zoom)*
  - `D3` `Image.id` getter + kiểm tra `VM` stack frame
  - `D4` `Date.toString` trap
  - `D5` `Function.toString` trap
  - `D6` `RegExp.toString` trap (Firefox / QQBrowser)
  - `D7` Kiểm tra toàn vẹn hàm native & in-page DevTools (`eruda`, `VConsole`)
  - `D8` Phát hiện automation (`webdriver`, CDP markers)
  - `D9` Inspect Element DOM getter trap
  - `D10` `Error.stack` getter trap
  - `D11` Phát hiện giả lập mobile UA trên desktop *(tùy chọn, mặc định tắt)*
  - `D12` `Error.message` getter trap (hỗ trợ cả Docked và Undocked DevTools)
- **DomProtector**: Theo dõi và tự động hoàn tác khi phần tử được chỉnh sửa qua DevTools, hỗ trợ 3 chế độ `attr`, `text`, `full`, circuit breaker chống vòng lặp, và vùng loại trừ `[dg-ignore]`.
- **Khóa tạm thời khi phát hiện**: làm mờ giao diện (`FrameProtector`), khóa tạm thời `console` (`ConsoleLock`), khóa tạm thời `fetch` / `XMLHttpRequest` / `sendBeacon` (`NetworkLock`).
- **Chặn phím tắt & thao tác**: chặn `F12`, `Ctrl+Shift+I/J/C`, `Ctrl+U/S`; tùy chọn chặn chuột phải, copy, cut, paste, bôi đen.
- **Theo dõi lịch sử vi phạm**: lưu trong `localStorage` với XOR obfuscation + FNV-1a checksum chống sửa tay cơ bản.
- **Không phụ thuộc backend**: hỗ trợ callback `onDetect` hoặc tùy chọn gửi sự kiện tới `reportUrl`.

## Cài đặt / Nhúng nhanh

### 1. Qua npm (ESM / CommonJS / TypeScript — an toàn SSR)

```bash
npm install @halcyon1902/devtools-guard
```

```js
// ESM (Vite, React, Vue, Next.js client component, ...)
import DevToolsGuard from '@halcyon1902/devtools-guard';

DevToolsGuard({
  ignoreLocalhost: true,
  disableContextMenu: true,
  onDetect(reason) {
    console.warn('Phát hiện DevTools:', reason);
  }
});
```

```js
// CommonJS
const { DevToolsGuard } = require('@halcyon1902/devtools-guard');
DevToolsGuard({ ignoreLocalhost: true });
```

> Khi import dưới dạng module (ESM/CJS), thư viện **không** tự khởi chạy và trả về no-op stub an toàn trên môi trường SSR (Node.js/Next.js/Nuxt không có `window`).

### 2. Nhúng trực tiếp bằng `<script>` (tự động)

```html
<script src="dist/devtools-guard.min.js" dg-ignore-localhost="true" dg-countdown="30"></script>
```

### 3. Nhúng `<script>` ở chế độ thủ công

Thêm thuộc tính `dg-manual` để tự truyền cấu hình bằng JavaScript:

```html
<script src="dist/devtools-guard.min.js" dg-manual></script>
<script>
  DevToolsGuard({
    ignoreLocalhost: true,
    disableContextMenu: true,
    disableCopy: false,
    protectTargets: 'body',
    onDetect: function (reason) {
      console.warn('Phát hiện DevTools:', reason);
    },
    onTamper: function (el) {
      console.warn('Phần tử bị chỉnh sửa trái phép:', el);
    },
    reportUrl: null, // Ví dụ: 'https://example.com/api/security-events'
    reportHeaders: null
  });
</script>
```

## Build từ source

```bash
npm install
npm run build
```

Các file được xuất trong `dist/`:
- `dist/devtools-guard.js` — bản trình duyệt (IIFE, dễ đọc)
- `dist/devtools-guard.min.js` — bản trình duyệt (IIFE, minified)
- `dist/devtools-guard.esm.js` — bản ES Module
- `dist/devtools-guard.cjs` — bản CommonJS

## Cấu hình

### Thuộc tính thẻ `<script>` (`dg-*`) & JS API tương ứng

| Thuộc tính `<script>` | JS Option | Mặc định | Mô tả |
|---|---|---|---|
| `dg-manual` | *(không có)* | *(không có)* | Không tự khởi động; gọi `DevToolsGuard(config)` thủ công |
| `dg-clear-log` | `clearLog` | `true` | Tự gọi `console.clear()` sau mỗi chu kỳ kiểm tra |
| `dg-disable-select` | `disableSelect` | `false` | Chặn bôi đen văn bản |
| `dg-disable-copy` | `disableCopy` | `false` | Chặn `Ctrl+C` / copy |
| `dg-disable-cut` | `disableCut` | `false` | Chặn `Ctrl+X` / cut |
| `dg-disable-paste` | `disablePaste` | `false` | Chặn `Ctrl+V` / paste |
| `dg-disable-contextmenu` | `disableContextMenu` | `false` | Chặn chuột phải |
| `dg-countdown` | `countdown` | `30` | Số giây đếm ngược trước khi tự chuyển hướng |
| `dg-redirect-url` | `redirectUrl` | origin hiện tại | URL chuyển hướng khi hết thời gian hoặc xóa cảnh báo |
| `dg-threshold` | `threshold` | `100` | Ngưỡng thời gian (ms) cho `D1` |
| `dg-ignore-localhost` | `ignoreLocalhost` | `false` | Bỏ qua kiểm tra trên `localhost` / `127.0.0.1` |
| `dg-protect` | `protectElements` | `[dg-protect]` | CSS selector các phần tử cần bảo vệ DOM |
| `dg-protect-targets` | `protectTargets` | `body` | CSS selector các phần tử cần làm mờ khi cảnh báo |
| `dg-disable-console` | `disableConsole` | `true` | Khóa tạm thời `console` khi hiện cảnh báo |
| `dg-disable-network` | `disableNetwork` | `true` | Khóa tạm thời `fetch`/`XHR`/`sendBeacon` khi hiện cảnh báo |
| `dg-enable-debugger` | `enableDebuggerCheck` | `false` | Bật `D1` (debugger timing) |
| `dg-enable-size` | `enableSizeCheck` | `false` | Bật `D2` (window size delta) |
| `dg-enable-emulation` | `enableEmulationCheck` | `false` | Bật `D11` (giả lập thiết bị di động) |

### Tùy chọn chỉ có qua JS API

| Thuộc tính | Mặc định | Mô tả |
|---|---|---|
| `ignore` | `null` | Hàm `() => boolean`; trả về `true` để bỏ qua kiểm tra |
| `initialDelay` | `500` | Thời gian chờ (ms) trước chu kỳ kiểm tra đầu tiên |
| `requiredViolations` | `2` | Số chu kỳ lặp cần thiết để xác nhận tín hiệu lặp |
| `storageSeed` | `<host>#devtools-guard` | Seed tùy chỉnh cho key và obfuscation trong `localStorage` |
| `reportUrl` | `null` | URL `POST` nhận JSON `{ reason, page, timestamp }` khi phát hiện |
| `reportHeaders` | `null` | Object headers tùy chọn gửi kèm `reportUrl` |
| `onDetect` | `null` | Callback `(reason) => void` thay thế giao diện cảnh báo mặc định |
| `onTamper` | `null` | Callback `(element) => void` khi phát hiện sửa DOM trái phép |

## Bảo vệ DOM (`dg-protect` & `dg-ignore`)

```html
<!-- Khóa toàn bộ nội dung, style, class, disabled, readonly -->
<div id="price-box" dg-protect="full">
  Tổng tiền: <strong>1.000.000đ</strong>
  <!-- Vùng bên trong [dg-ignore] được phép thay đổi bình thường -->
  <span dg-ignore>Số lượng: <input type="number" value="1"></span>
</div>

<!-- Chỉ bảo vệ textContent -->
<span dg-protect="text">Mã giảm giá: ABC</span>

<!-- Chỉ bảo vệ attribute (disabled, readonly, hidden, style) -->
<button id="submit-btn" dg-protect="attr" disabled>Xác nhận</button>
```

Cập nhật nội dung hợp lệ từ code (không bị coi là vi phạm):

```js
DevToolsGuard.safeUpdate('#price-box', 'Tổng tiền: <strong>2.000.000đ</strong>');

const handle = DevToolsGuard.protect('#submit-btn', { mode: 'attr' });
handle.setDisabled(false);
```

## API

- `DevToolsGuard(config)`: khởi động bộ phát hiện và bảo vệ DOM.
- `DevToolsGuard.stop()`: dừng bộ kiểm tra, gỡ event listener và mở khóa `console` / network / frame.
- `DevToolsGuard.status()`: trả về `{ active, strikes, history }`.
- `DevToolsGuard.protect(target, options)`: bảo vệ thêm phần tử theo ID, CSS selector, `Element` hoặc mảng.
- `DevToolsGuard.safeUpdate(target, newContent)`: cập nhật nội dung hợp lệ cho phần tử đang được bảo vệ.

## Demo

Mở file [demo/index.html](demo/index.html) trên trình duyệt để thử nghiệm các chế độ phát hiện và bảo vệ DOM.

## Giấy phép

Phát hành theo giấy phép [MIT](LICENSE).
