require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');

const app = express();
app.use(cors());
app.use(express.json());

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

// Daftar tarif laundry kiloan per kg
const TARIF_LAYANAN = {
  cuci_kering: 5000,
  cuci_setrika: 7000,
  express: 10000
};

// Inisialisasi tabel otomatis
async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY,
      nama_pelanggan VARCHAR(100) NOT NULL,
      no_hp VARCHAR(20) NOT NULL,
      jenis_layanan VARCHAR(50) NOT NULL,
      berat_kg NUMERIC(5,2) NOT NULL,
      total_harga INTEGER NOT NULL,
      status_cucian VARCHAR(30) DEFAULT 'DITERIMA',
      status_bayar VARCHAR(20) DEFAULT 'BELUM_LUNAS',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);
}
initDB().catch(console.error);

// Tampilkan halaman web kasir saat link Vercel dibuka
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

// [GET] Ambil semua pesanan laundry
app.get('/api/orders', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM orders ORDER BY id DESC');
    res.json({ success: true, total: result.rows.length, data: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// [GET] Ambil detail pesanan berdasarkan ID
app.get('/api/orders/:id', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM orders WHERE id = $1', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Pesanan tidak ditemukan' });
    }
    res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// [POST] Buat pesanan laundry baru
app.post('/api/orders', async (req, res) => {
  try {
    const { nama_pelanggan, no_hp, jenis_layanan, berat_kg } = req.body;
    const hargaPerKg = TARIF_LAYANAN[jenis_layanan];

    if (!nama_pelanggan || !no_hp || !hargaPerKg || !berat_kg || berat_kg <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Input tidak valid. Jenis layanan: cuci_kering, cuci_setrika, atau express'
      });
    }

    const total_harga = Math.round(Number(berat_kg) * hargaPerKg);
    const result = await pool.query(
      `INSERT INTO orders (nama_pelanggan, no_hp, jenis_layanan, berat_kg, total_harga)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [nama_pelanggan, no_hp, jenis_layanan, berat_kg, total_harga]
    );

    res.status(201).json({
      success: true,
      message: 'Pesanan laundry berhasil dibuat',
      data: result.rows[0]
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// [PUT] Perbarui data/status pesanan laundry
app.put('/api/orders/:id', async (req, res) => {
  try {
    const existing = await pool.query('SELECT * FROM orders WHERE id = $1', [req.params.id]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Pesanan tidak ditemukan' });
    }

    const current = existing.rows[0];
    const jenis_layanan = req.body.jenis_layanan || current.jenis_layanan;
    const berat_kg = req.body.berat_kg ? Number(req.body.berat_kg) : Number(current.berat_kg);
    const hargaPerKg = TARIF_LAYANAN[jenis_layanan] || 7000;
    const total_harga = Math.round(berat_kg * hargaPerKg);
    const status_cucian = req.body.status_cucian || current.status_cucian;
    const status_bayar = req.body.status_bayar || current.status_bayar;

    const result = await pool.query(
      `UPDATE orders
       SET jenis_layanan = $1, berat_kg = $2, total_harga = $3, status_cucian = $4, status_bayar = $5
       WHERE id = $6 RETURNING *`,
      [jenis_layanan, berat_kg, total_harga, status_cucian, status_bayar, req.params.id]
    );

    res.json({
      success: true,
      message: 'Pesanan berhasil diperbarui',
      data: result.rows[0]
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// [DELETE] Hapus pesanan laundry
app.delete('/api/orders/:id', async (req, res) => {
  try {
    const result = await pool.query('DELETE FROM orders WHERE id = $1 RETURNING *', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Pesanan tidak ditemukan' });
    }
    res.json({
      success: true,
      message: `Pesanan ID ${req.params.id} berhasil dihapus`,
      deleted: result.rows[0]
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`Order Service berjalan di port ${PORT}`));
}

module.exports = app;