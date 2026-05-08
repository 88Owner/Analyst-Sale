# Hướng Dẫn Cài Đặt & Chạy Ứng Dụng


### Bắt Buộc Cài Đặt:
1. **Git** - Để clone repository
   - Download: https://git-scm.com/download
   
2. **Docker** - Để chạy ứng dụng trong container
   - Windows: https://www.docker.com/products/docker-desktop
   - Đảm bảo Docker Desktop đang chạy

### Kiểm Tra Cài Đặt:
Mở Command Prompt hoặc PowerShell và chạy:
```bash
git --version
docker --version
docker-compose --version
```
---
## Các Bước Cài Đặt

### Bước 1: Clone Repository

git clone https://github.com/88Owner/Analyst-Sale.git

### Bước 2: Khởi Động Ứng Dụng với Docker

docker-compose up --build

## Truy Cập Ứng Dụng

Sau khi khởi động thành công, mở trình duyệt web và truy cập:

http://localhost:5173

## Xử Lý Vấn Đề Thường Gặp

### Lỗi: Port 5173 đã bị sử dụng
**Giải pháp:**
1. Tìm process đang dùng port 5173:
   ```bash
   netstat -ano | findstr :5173
   ```
2. Hoặc thay đổi port trong `docker-compose.yml`:
   ```yaml
   ports:
     - "8080:5173"  # Thay 5173 thành port khác
   ```
3. Chạy lại: `docker-compose up --build`

### Lỗi: Docker Desktop không khởi động
**Giải pháp:**
1. Khởi động Docker Desktop từ Start Menu
2. Đợi cho biểu tượng Docker trên taskbar hiện xanh
3. Thử lại lệnh docker

### Lỗi: Permission denied
**Giải pháp:**
- Mở Command Prompt/PowerShell **dưới quyền Administrator**
- Chạy lại các lệnh docker

