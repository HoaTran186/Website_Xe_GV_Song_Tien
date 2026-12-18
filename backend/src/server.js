const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const app = require('./app');
const { initDb } = require('./db/database');

const PORT = process.env.PORT || 5000;

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Server Quản lý Xe & GV Sông Tiền đang chạy tại http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Không thể khởi tạo cơ sở dữ liệu:', err);
    process.exit(1);
  });
