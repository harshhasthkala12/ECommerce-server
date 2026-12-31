# Product rating migration

Back up the shared MongoDB database and test recovery before production execution. Run this during a maintenance window so Dashboard moderation and storefront review writes cannot race the backfill. The script reads the existing `reviews` collection and never changes reviews, review status, product `review_id`, or customer relationships. It aborts if approved ratings are invalid. Repeat the preview after applying; it should report zero changes.

From the server repository with `MONGODB_URI` set to the target database:

```sh
node scripts/migrate-product-rating.cjs
node scripts/migrate-product-rating.cjs --apply
node scripts/migrate-product-rating.cjs
```

The default command is a read-only preview. `--apply` recalculates each Product `rating` from approved Review documents, unsets legacy rating fields, builds scalar rating indexes and the shared registered-customer uniqueness index (which excludes absent customer IDs), then removes legacy Product indexes. Index creation will fail if existing registered reviews violate the unique rule; resolve those records manually without deleting reviews. The script is idempotent and is not run at application startup.
