import { sanitizeText } from './authService.js';

export function calculateMenuHpp(menuItem, ingredients) {
  const ingMap = new Map(ingredients.map((i) => [i.id, i]));
  return menuItem.recipe.reduce((sum, req) => {
    const ing = ingMap.get(req.ingredientId);
    return sum + (ing ? ing.unitCost * req.qty : 0);
  }, 0);
}

export function getMenuWithMeta(store) {
  const { menuItems, ingredients } = store.state;
  const ingMap = new Map(ingredients.map((i) => [i.id, i]));

  return menuItems.map((menu) => {
    const hpp = calculateMenuHpp(menu, ingredients);
    let maxPortions = Infinity;
    const recipeDetails = menu.recipe.map((r) => {
      const ing = ingMap.get(r.ingredientId);
      const available = ing ? Math.floor(ing.stock / r.qty) : 0;
      if (available < maxPortions) maxPortions = available;
      return {
        ingredientId: r.ingredientId,
        ingredientName: ing ? ing.name : r.ingredientId,
        qty: r.qty,
        unit: ing ? ing.unit : '',
      };
    });

    return {
      ...menu,
      hpp,
      marginPerUnit: menu.price - hpp,
      marginPercent: menu.price > 0 ? Math.round(((menu.price - hpp) / menu.price) * 100) : 0,
      availablePortions: Number.isFinite(maxPortions) ? maxPortions : 0,
      recipeDetails,
    };
  });
}

export function processSale(store, { items, paymentMethod = 'QRIS', cashReceived = 0, cashier = 'Kasir', cashierId = null, actor = 'kasir', role = 'kasir' }) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('Keranjang belanja masih kosong.');
  }

  const validMethods = ['Tunai', 'QRIS', 'Transfer'];
  const method = validMethods.includes(paymentMethod) ? paymentMethod : 'QRIS';

  const menuMap = new Map(store.state.menuItems.map((m) => [m.id, m]));
  const ingMap = new Map(store.state.ingredients.map((i) => [i.id, i]));

  // Aggregate required ingredients & build validated line items
  const requiredIngredients = new Map();
  const lineItems = [];

  for (const reqItem of items) {
    const menu = menuMap.get(reqItem.menuId);
    const qty = Number(reqItem.qty);
    if (!menu) {
      throw new Error(`Menu dengan ID "${reqItem.menuId}" tidak ditemukan.`);
    }
    if (!Number.isInteger(qty) || qty <= 0) {
      throw new Error(`Jumlah pesanan untuk "${menu.name}" harus bilangan bulat positif.`);
    }

    for (const r of menu.recipe) {
      const prev = requiredIngredients.get(r.ingredientId) || 0;
      requiredIngredients.set(r.ingredientId, prev + r.qty * qty);
    }

    const unitHpp = calculateMenuHpp(menu, store.state.ingredients);
    lineItems.push({
      menuId: menu.id,
      name: menu.name,
      qty,
      unitPrice: menu.price,
      unitHpp,
      subtotal: menu.price * qty,
      totalHpp: unitHpp * qty,
      recipe: menu.recipe,
    });
  }

  // Validate stock availability before mutating
  for (const [ingId, needed] of requiredIngredients.entries()) {
    const ing = ingMap.get(ingId);
    if (!ing || ing.stock < needed) {
      throw new Error(
        `Stok "${ing ? ing.name : ingId}" tidak mencukupi (butuh ${needed} ${ing ? ing.unit : ''}, tersisa ${ing ? ing.stock : 0} ${ing ? ing.unit : ''}).`
      );
    }
  }

  const totalAmount = lineItems.reduce((s, it) => s + it.subtotal, 0);
  const totalHpp = lineItems.reduce((s, it) => s + it.totalHpp, 0);
  const paidAmount = method === 'Tunai' ? Number(cashReceived) : totalAmount;

  if (method === 'Tunai' && (Number.isNaN(paidAmount) || paidAmount < totalAmount)) {
    throw new Error(`Uang tunai kurang. Total tagihan Rp ${totalAmount.toLocaleString('id-ID')}.`);
  }

  // Deduct stock atomically
  for (const [ingId, needed] of requiredIngredients.entries()) {
    const ing = ingMap.get(ingId);
    ing.stock = Math.max(0, ing.stock - needed);
  }

  const nextNum = 1001 + store.state.transactions.length;
  const tx = {
    id: `TRX-${nextNum}`,
    timestamp: new Date().toISOString(),
    cashierId,
    cashier: sanitizeText(cashier, 60) || 'Kasir',
    paymentMethod: method,
    items: lineItems,
    totalAmount,
    totalHpp,
    grossProfit: totalAmount - totalHpp,
    cashReceived: paidAmount,
    change: method === 'Tunai' ? paidAmount - totalAmount : 0,
  };

  store.state.transactions.push(tx);
  store.addAuditLog({
    actor,
    role,
    action: 'POS_TRANSACTION',
    detail: `Transaksi ${tx.id} sebesar Rp ${totalAmount.toLocaleString('id-ID')} (${method}), stok bahan otomatis terpotong.`,
    status: 'SUCCESS',
  });
  store.save();

  return tx;
}

export function restockIngredient(store, { ingredientId, addedQty, newDaysToExpiry, recordAsExpense = true, actor = 'owner', role = 'owner' }) {
  const ing = store.state.ingredients.find((i) => i.id === ingredientId);
  if (!ing) {
    throw new Error('Bahan baku tidak ditemukan.');
  }
  const qty = Number(addedQty);
  if (Number.isNaN(qty) || qty <= 0) {
    throw new Error('Jumlah restock harus lebih besar dari 0.');
  }

  ing.stock += qty;
  if (newDaysToExpiry && Number(newDaysToExpiry) > 0) {
    ing.daysToExpiry = Number(newDaysToExpiry);
  } else {
    ing.daysToExpiry = ing.shelfLifeDays;
  }

  const totalCost = Math.round(qty * ing.unitCost);

  if (recordAsExpense) {
    store.state.expenses.push({
      id: `EXP-${101 + store.state.expenses.length}`,
      timestamp: new Date().toISOString(),
      category: 'Pembelian Bahan Baku',
      description: `Restock ${ing.name} (+${qty} ${ing.unit})`,
      amount: totalCost,
      recordedBy: actor,
    });
  }

  store.addAuditLog({
    actor,
    role,
    action: 'STOCK_RESTOCK',
    detail: `Restock ${ing.name} sebanyak +${qty} ${ing.unit} (Rp ${totalCost.toLocaleString('id-ID')})`,
    status: 'SUCCESS',
  });
  store.save();

  return { ingredient: ing, totalCost };
}
