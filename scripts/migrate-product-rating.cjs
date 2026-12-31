/* Run with MONGODB_URI set. Preview is the default; --apply writes changes. */
const mongoose = require('mongoose');

async function main() {
  const apply = process.argv.includes('--apply');
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI);
  const products = mongoose.connection.collection('products');
  const reviews = mongoose.connection.collection('reviews');
  let scanned = 0;
  let changed = 0;
  try {
    for await (const product of products.find({}, { projection: { rating: 1, ratings: 1, reviewCount: 1 } })) {
      scanned++;
      const result = await reviews.aggregate([
        { $match: { product_id: product._id, status: 'approved' } },
        { $group: { _id: null, average: { $avg: '$rating' }, invalid: { $sum: { $cond: [{ $and: [{ $gte: ['$rating', 1] }, { $lte: ['$rating', 5] }, { $eq: ['$rating', { $trunc: '$rating' }] }] }, 0, 1] } } } },
      ]).toArray();
      const group = result[0];
      if (group && (group.invalid || !Number.isFinite(group.average))) throw new Error(`Invalid approved rating for product ${product._id}`);
      const rating = Math.round((group?.average ?? 0) * 10) / 10;
      const needsChange = product.rating !== rating || Object.hasOwn(product, 'ratings') || Object.hasOwn(product, 'reviewCount');
      if (!needsChange) continue;
      changed++;
      if (apply) await products.updateOne({ _id: product._id }, { $set: { rating }, $unset: { ratings: '', reviewCount: '' } });
    }
    if (apply) {
      await products.createIndex({ category: 1, status: 1, rating: -1 }, { name: 'product_category_rating_listing_v2' });
      await products.createIndex({ status: 1, rating: -1 }, { name: 'product_status_rating_listing_v2' });
      await reviews.createIndex({ product_id: 1, customer_id: 1 }, { unique: true, partialFilterExpression: { customer_id: { $exists: true } }, name: 'review_product_customer_unique' });
      for (const index of await products.indexes()) {
        if (index.name !== '_id_' && (Object.keys(index.key).some((field) => field === 'ratings' || field.startsWith('ratings.') || field === 'reviewCount') || (index.key.category === 1 && index.key.status === 1 && index.key.rating === -1 && index.name !== 'product_category_rating_listing_v2') || (index.key.status === 1 && index.key.rating === -1 && Object.keys(index.key).length === 2 && index.name !== 'product_status_rating_listing_v2'))) await products.dropIndex(index.name);
      }
    }
    console.log(`${apply ? 'Applied' : 'Preview'}: scanned ${scanned} products; ${changed} need changes.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
