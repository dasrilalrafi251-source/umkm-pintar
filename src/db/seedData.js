import crypto from 'node:crypto';

export function hashPassword(password, salt) {
  return crypto.createHash('sha256').update(`${salt}:${password}`).digest('hex');
}

export function createSeedData(referenceDate = new Date()) {
  const ownerSalt = 'umkm_owner_salt_2026';
  const kasirSalt = 'umkm_kasir_salt_2026';

  const users = [
    {
      id: 'usr-owner',
      username: 'owner',
      name: 'Budi Santoso (Pemilik)',
      role: 'owner',
      salt: ownerSalt,
      passwordHash: hashPassword('owner123', ownerSalt),
    },
    {
      id: 'usr-kasir',
      username: 'kasir',
      name: 'Siti Rahma (Kasir)',
      role: 'kasir',
      salt: kasirSalt,
      passwordHash: hashPassword('kasir123', kasirSalt),
    },
  ];

  const ingredients = [
    {
      id: 'ing-kopi',
      name: 'Biji Kopi Arabika',
      unit: 'gram',
      stock: 420,
      minStock: 500,
      unitCost: 220, // Rp 220 / gram (Rp 220.000 / kg)
      shelfLifeDays: 60,
      daysToExpiry: 45,
      category: 'Minuman',
    },
    {
      id: 'ing-susu',
      name: 'Susu UHT Full Cream',
      unit: 'ml',
      stock: 3200,
      minStock: 4000,
      unitCost: 20, // Rp 20.000 / liter
      shelfLifeDays: 7,
      daysToExpiry: 3,
      category: 'Minuman',
    },
    {
      id: 'ing-gula-aren',
      name: 'Gula Aren Cair',
      unit: 'ml',
      stock: 1800,
      minStock: 1000,
      unitCost: 35,
      shelfLifeDays: 30,
      daysToExpiry: 22,
      category: 'Minuman',
    },
    {
      id: 'ing-beras',
      name: 'Beras Pandan Wangi',
      unit: 'gram',
      stock: 9500,
      minStock: 6000,
      unitCost: 16, // Rp 16.000 / kg
      shelfLifeDays: 90,
      daysToExpiry: 75,
      category: 'Bahan Pokok',
    },
    {
      id: 'ing-ayam',
      name: 'Ayam Fillet Segar',
      unit: 'gram',
      stock: 4800,
      minStock: 3500,
      unitCost: 58, // Rp 58.000 / kg
      shelfLifeDays: 4,
      daysToExpiry: 2, // Rawan basi jika pemakaian lambat
      category: 'Protein',
    },
    {
      id: 'ing-telur',
      name: 'Telur Ayam Negeri',
      unit: 'butir',
      stock: 28,
      minStock: 35,
      unitCost: 2200,
      shelfLifeDays: 14,
      daysToExpiry: 9,
      category: 'Protein',
    },
    {
      id: 'ing-sambal',
      name: 'Sambal Bawang & Cabai',
      unit: 'gram',
      stock: 1600,
      minStock: 800,
      unitCost: 45,
      shelfLifeDays: 5,
      daysToExpiry: 2, // Rawan basi (waste risk)
      category: 'Bumbu',
    },
    {
      id: 'ing-teh',
      name: 'Daun Teh Melati Premium',
      unit: 'gram',
      stock: 650,
      minStock: 300,
      unitCost: 110,
      shelfLifeDays: 90,
      daysToExpiry: 65,
      category: 'Minuman',
    },
    {
      id: 'ing-pisang',
      name: 'Pisang Kepok Matang',
      unit: 'buah',
      stock: 55,
      minStock: 20,
      unitCost: 1500,
      shelfLifeDays: 4,
      daysToExpiry: 2, // Stok berlebih & rawan basi!
      category: 'Snack',
    },
  ];

  const menuItems = [
    {
      id: 'menu-kopsu',
      name: 'Es Kopi Susu Gula Aren',
      category: 'Minuman',
      price: 22000,
      icon: '☕',
      recipe: [
        { ingredientId: 'ing-kopi', qty: 18 },
        { ingredientId: 'ing-susu', qty: 140 },
        { ingredientId: 'ing-gula-aren', qty: 30 },
      ],
    },
    {
      id: 'menu-americano',
      name: 'Iced Americano Arabika',
      category: 'Minuman',
      price: 18000,
      icon: '🧊',
      recipe: [
        { ingredientId: 'ing-kopi', qty: 20 },
      ],
    },
    {
      id: 'menu-esteh',
      name: 'Es Teh Melati Madu',
      category: 'Minuman',
      price: 10000,
      icon: '🧋',
      recipe: [
        { ingredientId: 'ing-teh', qty: 8 },
        { ingredientId: 'ing-gula-aren', qty: 15 },
      ],
    },
    {
      id: 'menu-ayam-geprek',
      name: 'Nasi Ayam Geprek Sambal Bawang',
      category: 'Makanan',
      price: 25000,
      icon: '🍗',
      recipe: [
        { ingredientId: 'ing-beras', qty: 180 },
        { ingredientId: 'ing-ayam', qty: 130 },
        { ingredientId: 'ing-sambal', qty: 30 },
      ],
    },
    {
      id: 'menu-nasi-telur',
      name: 'Nasi Telur Crispy Nusantara',
      category: 'Makanan',
      price: 16000,
      icon: '🍳',
      recipe: [
        { ingredientId: 'ing-beras', qty: 170 },
        { ingredientId: 'ing-telur', qty: 2 },
        { ingredientId: 'ing-sambal', qty: 20 },
      ],
    },
    {
      id: 'menu-pisang-goreng',
      name: 'Pisang Goreng Gula Aren',
      category: 'Snack',
      price: 15000,
      icon: '🍌',
      recipe: [
        { ingredientId: 'ing-pisang', qty: 3 },
        { ingredientId: 'ing-gula-aren', qty: 20 },
      ],
    },
  ];

  // Helper HPP map
  const ingMap = new Map(ingredients.map((i) => [i.id, i]));
  const calcHpp = (menu) =>
    menu.recipe.reduce((sum, r) => {
      const ing = ingMap.get(r.ingredientId);
      return sum + (ing ? ing.unitCost * r.qty : 0);
    }, 0);

  // Generate 14 days of deterministic realistic transactions
  const transactions = [];
  const paymentMethods = ['QRIS', 'Tunai', 'QRIS', 'Transfer', 'Tunai'];
  let txCounter = 1001;

  for (let daysAgo = 13; daysAgo >= 0; daysAgo--) {
    const dayDate = new Date(referenceDate);
    dayDate.setDate(dayDate.getDate() - daysAgo);
    const dayOfWeek = dayDate.getDay(); // 0=Sun, 5=Fri, 6=Sat
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 5 || dayOfWeek === 6;
    const trendBoost = daysAgo < 5 ? 1.15 : 1.0; // Pertumbuhan 5 hari terakhir
    const baseOrders = isWeekend ? 11 : 7;
    const totalOrders = Math.round(baseOrders * trendBoost);

    for (let o = 0; o < totalOrders; o++) {
      const txTime = new Date(dayDate);
      txTime.setHours(9 + (o % 11), (o * 17 + daysAgo * 7) % 60, 0, 0);

      // Deterministic basket selection
      const seed = (daysAgo + 1) * 31 + (o + 1) * 13;
      const basket = [];

      // Primary item (most popular: Kopi Susu & Ayam Geprek)
      const primaryIdx = seed % 10 < 4 ? 0 : seed % 10 < 7 ? 3 : seed % menuItems.length;
      const primaryMenu = menuItems[primaryIdx];
      const primaryQty = (seed % 3 === 0) ? 2 : 1;
      basket.push({ menu: primaryMenu, qty: primaryQty });

      // Secondary item
      if (seed % 2 === 0) {
        const secondaryIdx = (primaryIdx + 1 + (seed % 4)) % menuItems.length;
        if (secondaryIdx !== primaryIdx) {
          basket.push({ menu: menuItems[secondaryIdx], qty: 1 });
        }
      }

      const items = basket.map(({ menu, qty }) => {
        const unitHpp = calcHpp(menu);
        return {
          menuId: menu.id,
          name: menu.name,
          qty,
          unitPrice: menu.price,
          unitHpp,
          subtotal: menu.price * qty,
          totalHpp: unitHpp * qty,
          recipe: menu.recipe,
        };
      });

      const totalAmount = items.reduce((s, it) => s + it.subtotal, 0);
      const totalHpp = items.reduce((s, it) => s + it.totalHpp, 0);
      const paymentMethod = paymentMethods[seed % paymentMethods.length];

      transactions.push({
        id: `TRX-${txCounter++}`,
        timestamp: txTime.toISOString(),
        cashierId: o % 2 === 0 ? 'usr-kasir' : 'usr-owner',
        cashier: o % 2 === 0 ? 'Siti Rahma (Kasir)' : 'Budi Santoso (Pemilik)',
        paymentMethod,
        items,
        totalAmount,
        totalHpp,
        grossProfit: totalAmount - totalHpp,
        cashReceived: paymentMethod === 'Tunai' ? Math.ceil(totalAmount / 10000) * 10000 : totalAmount,
        change: paymentMethod === 'Tunai' ? Math.ceil(totalAmount / 10000) * 10000 - totalAmount : 0,
      });
    }
  }

  const makeDateIso = (daysAgo) => {
    const d = new Date(referenceDate);
    d.setDate(d.getDate() - daysAgo);
    return d.toISOString();
  };

  const expenses = [
    {
      id: 'EXP-101',
      timestamp: makeDateIso(12),
      category: 'Sewa Tempat',
      description: 'Sewa kios bulanan (porsi 2 minggu)',
      amount: 1250000,
      recordedBy: 'Budi Santoso (Pemilik)',
    },
    {
      id: 'EXP-102',
      timestamp: makeDateIso(10),
      category: 'Listrik & Air',
      description: 'Token listrik PLN & PDAM kedai',
      amount: 420000,
      recordedBy: 'Budi Santoso (Pemilik)',
    },
    {
      id: 'EXP-103',
      timestamp: makeDateIso(7),
      category: 'Gaji Karyawan',
      description: 'Upah mingguan 1 kasir & 1 staf dapur',
      amount: 1100000,
      recordedBy: 'Budi Santoso (Pemilik)',
    },
    {
      id: 'EXP-104',
      timestamp: makeDateIso(4),
      category: 'Kemasan & Operasional',
      description: 'Cup plastik, sedotan, box nasi & gas LPG',
      amount: 345000,
      recordedBy: 'Budi Santoso (Pemilik)',
    },
    {
      id: 'EXP-105',
      timestamp: makeDateIso(2),
      category: 'Internet & Pemasaran',
      description: 'Wi-Fi kasir & promo lokal Instagram',
      amount: 185000,
      recordedBy: 'Budi Santoso (Pemilik)',
    },
  ];

  const auditLogs = [
    {
      id: 'AUD-1',
      timestamp: makeDateIso(1),
      actor: 'system',
      role: 'system',
      action: 'SYSTEM_INIT',
      detail: 'Inisialisasi database UMKM Pintar untuk Kedai Kopi & Nasi Nusantara',
      status: 'SUCCESS',
    },
  ];

  return {
    businessProfile: {
      name: 'Kedai Kopi & Nasi Nusantara',
      owner: 'Budi Santoso',
      category: 'UMKM Kuliner & Minuman',
      address: 'Jl. RS Fatmawati No. 45, Jakarta Selatan',
      investorPartner: 'Nusantara Fintech MSME Fund (Seed Funding)',
    },
    users,
    ingredients,
    menuItems,
    transactions,
    expenses,
    auditLogs,
  };
}
