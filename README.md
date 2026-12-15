# 114 Khánh Hội · Quản lý PCCC & CNCH

Ứng dụng web/PWA quản lý cơ sở, hạ tầng PCCC và tiếp nhận báo cáo sự cố tại phường Khánh Hội. Giao diện tiếng Việt, tối ưu điện thoại và máy tính. Dữ liệu vận hành lưu trên Supabase PostgreSQL và được làm mới định kỳ giữa người dùng; ứng dụng không chứa dữ liệu mẫu.

## Chức năng

- Đăng nhập email/mật khẩu, đăng ký tài khoản chờ duyệt và phân quyền `admin`, `dispatcher`, `member`.
- Bảng điều khiển thống kê cơ sở, hạ tầng, sự cố; biểu đồ hoạt động 7 ngày.
- Quản lý cơ sở PCCC: địa chỉ, liên hệ, mức nguy cơ, tình trạng, ngày kiểm tra và GPS.
- Quản lý hạ tầng: trụ nước, nguồn nước, thiết bị; tình trạng, ngày kiểm tra và GPS.
- Ghi nhận/tra cứu sự cố, cập nhật trạng thái bởi điều phối viên/quản trị viên, xuất dữ liệu CSV.
- Quản trị viên kích hoạt/khóa tài khoản và phân vai trò. RLS trong PostgreSQL là lớp phân quyền thực tế; ẩn nút trên giao diện không thay thế bảo mật cơ sở dữ liệu.
- Bản đồ OpenStreetMap để tham khảo vị trí; tọa độ cơ sở chỉ xuất hiện sau khi đơn vị nhập và kiểm chứng.
- Cài như PWA và lưu bộ khung ứng dụng để mở ngoại tuyến. Đăng nhập, dữ liệu và bản đồ vẫn cần Internet.

> **Khẩn cấp:** Gọi **114** ngay. Biểu mẫu trong app chỉ phục vụ ghi nhận và quản lý nội bộ; không kết nối tổng đài, không gửi yêu cầu cứu hộ và không thay thế quy trình báo cháy chính thức.

## Cài đặt Supabase

1. Tạo project Supabase mới; bật Authentication → Providers → Email. Bật xác nhận email theo quy trình của đơn vị.
2. Trong SQL Editor, chạy toàn bộ [`database/schema.sql`](database/schema.sql). Script tạo bảng, chỉ mục, trigger hồ sơ, chính sách Row Level Security.
3. Mở `config.js`, điền Project URL và **anon/public key** trong Project Settings → API:

   ```js
   window.PCCC_CONFIG = {
     supabaseUrl: "https://YOUR-PROJECT.supabase.co",
     supabaseAnonKey: "YOUR_SUPABASE_ANON_PUBLIC_KEY"
   };
   ```

   `config.js` trong repository được để trống có chủ ý. `config.example.js` là mẫu. **Không bao giờ đưa `service_role` key, mật khẩu cơ sở dữ liệu hay secret vào mã frontend.** Anon key được thiết kế để dùng ở trình duyệt; RLS phải được bật như schema cung cấp.
4. Chạy ứng dụng qua HTTPS hoặc localhost (không mở trực tiếp bằng `file://`). Có thể dùng bất kỳ static hosting nào hỗ trợ HTTPS, ví dụ GitHub Pages:

   ```bash
   python3 -m http.server 8000
   ```

   Mở `http://localhost:8000`.
5. Tạo tài khoản đầu tiên trong trang đăng nhập bằng “Gửi yêu cầu đăng ký”, xác nhận email nếu được yêu cầu. Trong Supabase SQL Editor, nâng tài khoản đầu tiên thành quản trị viên:

   ```sql
   update public.profiles
   set role = 'admin', is_active = true
   where id = (select id from auth.users where email = 'admin@donvi.gov.vn');
   ```

   Thay email ví dụ bằng email đã đăng ký. Tài khoản tiếp theo có thể đăng ký từ app; quản trị viên xác minh rồi kích hoạt và phân quyền trong mục **Tài khoản**.
6. Nhập dữ liệu cơ sở/hạ tầng đã được đơn vị xác minh. Thêm GPS để mở điểm trên OpenStreetMap. Không sử dụng dữ liệu mẫu cho điều phối thực tế.

## Vai trò

| Vai trò | Quyền |
| --- | --- |
| `member` | Xem dữ liệu đã cấp quyền, gửi báo cáo sự cố |
| `dispatcher` | Quyền thành viên, quản lý danh mục và cập nhật trạng thái sự cố |
| `admin` | Quyền điều phối, quản lý tài khoản và vai trò |

Tài khoản đăng ký mới mặc định `is_active = false` và không thể đọc/ghi dữ liệu nghiệp vụ cho đến khi được duyệt. Mọi quyền dữ liệu được thực thi bằng chính sách RLS trên Supabase.

## Triển khai và vận hành

- Đây là static web app, không cần bước build hoặc thư viện runtime bên thứ ba. Ứng dụng gọi Supabase Auth/PostgREST qua HTTPS và làm mới dữ liệu mỗi 15 giây khi trang đang mở; không dùng realtime websocket. Supabase là dịch vụ backend riêng; người triển khai cần sở hữu/cấu hình project và hosting.
- Giữ nguyên `config.js` trống trong GitHub nếu project URL/key được thiết lập riêng khi deploy. Project URL và anon key là thông tin công khai, nhưng không được dùng thay cho chính sách RLS.
- Trước khi dùng dữ liệu vận hành, hãy kiểm tra chính sách lưu giữ dữ liệu, quyền truy cập, sao lưu và quy trình ứng phó sự cố của đơn vị.
- PWA cache chỉ lưu giao diện; dữ liệu sự cố không được lưu offline. Khi mất Internet, gọi 114 theo quy trình hiện hành và không dựa vào số liệu đã cache để điều phối.
