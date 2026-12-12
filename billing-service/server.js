require('dotenv').config();
const express = require('express');
const cors = require('cors');
const axios = require('axios');
const Database = require('better-sqlite3');

const app = express();
app.use(cors());
app.use(express.json());

const CLOUD_URL = process.env.CLOUD_ORDER_URL;
const db = new Database('billing_local.db');

// Inisialisasi tabel lokal SQLite
db.exec(`
  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    nama_pelanggan TEXT NOT NULL,
    total_tagihan INTEGER NOT NULL,
    uang_dibayar INTEGER NOT NULL,
    kembalian INTEGER NOT NULL,
    metode_bayar TEXT NOT NULL,
    waktu_bayar TEXT DEFAULT (datetime('now', 'localtime'))
  );
`);

// 1. [GET ke Cloud] Cek tagihan pesanan dari Service 1 (Vercel)
app.get('/api/billing/cek-tagihan/:orderId', async (req, res) => {
  try {
    const response = await axios.get(`${CLOUD_URL}/api/orders/${req.params.orderId}`);
    const order = response.data.data;

    res.json({
      success: true,
      sumber_data: 'Service 1 (Vercel Cloud)',
      rincian_tagihan: {
        order_id: order.id,
        nama_pelanggan: order.nama_pelanggan,
        layanan: order.jenis_layanan,
        berat_kg: order.berat_kg,
        total_tagihan: order.total_harga,
        status_cucian: order.status_cucian,
        status_bayar: order.status_bayar
      }
    });
  } catch (err) {
    const status = err.response?.status || 500;
    res.status(status).json({
      success: false,
      message: err.response?.data?.message || 'Gagal mengambil data dari Cloud Service'
    });
  }
});

// 2. [POST ke Cloud] Buat pesanan via kasir lokal -> diteruskan ke Service 1 (Vercel)
app.post('/api/billing/buat-order', async (req, res) => {
  try {
    const response = await axios.post(`${CLOUD_URL}/api/orders`, req.body);
    res.status(201).json({
      success: true,
      message: 'Order berhasil diteruskan ke Cloud Service (Vercel)',
      data_cloud: response.data.data
    });
  } catch (err) {
    const status = err.response?.status || 500;
    res.status(status).json({
      success: false,
      message: err.response?.data?.message || 'Gagal mengirim order ke Cloud Service'
    });
  }
});

// 3. [GET + PUT ke Cloud] Proses pelunasan & update status di Service 1 (Vercel)
app.post('/api/billing/bayar/:orderId', async (req, res) => {
  try {
    const { uang_dibayar, metode_bayar = 'TUNAI' } = req.body;
    const orderId = req.params.orderId;

    // Ambil tagihan terkini dari Cloud (GET)
    const orderRes = await axios.get(`${CLOUD_URL}/api/orders/${orderId}`);
    const order = orderRes.data.data;

    if (order.status_bayar === 'LUNAS') {
      return res.status(400).json({ success: false, message: 'Pesanan ini sudah lunas' });
    }
    if (!uang_dibayar || uang_dibayar < order.total_harga) {
      return res.status(400).json({
        success: false,
        message: `Uang bayar kurang. Total tagihan: Rp${order.total_harga}`
      });
    }

    const kembalian = uang_dibayar - order.total_harga;

    // Simpan transaksi pembayaran ke SQLite Lokal
    const stmt = db.prepare(`
      INSERT INTO payments (order_id, nama_pelanggan, total_tagihan, uang_dibayar, kembalian, metode_bayar)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(
      order.id,
      order.nama_pelanggan,
      order.total_harga,
      uang_dibayar,
      kembalian,
      metode_bayar
    );

    // Update status pesanan di Cloud (PUT)
    const updateCloud = await axios.put(`${CLOUD_URL}/api/orders/${orderId}`, {
      status_cucian: 'SELESAI',
      status_bayar: 'LUNAS'
    });

    res.status(201).json({
      success: true,
      message: 'Pembayaran tercatat di lokal & status di Vercel diperbarui menjadi LUNAS',
      struk_lokal: {
        payment_id: info.lastInsertRowid,
        order_id: order.id,
        nama_pelanggan: order.nama_pelanggan,
        total_tagihan: order.total_harga,
        uang_dibayar,
        kembalian,
        metode_bayar
      },
      status_cloud_terkini: updateCloud.data.data
    });
  } catch (err) {
    const status = err.response?.status || 500;
    res.status(status).json({
      success: false,
      message: err.response?.data?.message || err.message
    });
  }
});

// 4. [DELETE ke Cloud] Batalkan transaksi lokal sekaligus hapus order di Service 1 (Vercel)
app.delete('/api/billing/batalkan/:orderId', async (req, res) => {
  try {
    const orderId = req.params.orderId;

    // Hapus data order di Cloud (DELETE)
    const deleteCloud = await axios.delete(`${CLOUD_URL}/api/orders/${orderId}`);

    // Hapus catatan pembayaran di SQLite lokal jika ada
    const delLocal = db.prepare('DELETE FROM payments WHERE order_id = ?').run(orderId);

    res.json({
      success: true,
      message: `Order ID ${orderId} dihapus dari Vercel dan database kasir lokal`,
      lokal_dihapus: delLocal.changes,
      cloud_response: deleteCloud.data
    });
  } catch (err) {
    const status = err.response?.status || 500;
    res.status(status).json({
      success: false,
      message: err.response?.data?.message || 'Gagal membatalkan order di Cloud Service'
    });
  }
});

// [GET Lokal] Lihat riwayat pembayaran yang tersimpan di SQLite lokal
app.get('/api/billing/riwayat', (req, res) => {
  const rows = db.prepare('SELECT * FROM payments ORDER BY id DESC').all();
  res.json({ success: true, total: rows.length, data: rows });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`Billing Service (Lokal) berjalan di http://localhost:${PORT}`);
  console.log(`Terhubung ke Cloud Order Service: ${CLOUD_URL}`);
});