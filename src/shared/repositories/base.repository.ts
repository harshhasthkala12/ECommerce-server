import { Model, ProjectionType, QueryOptions, UpdateQuery } from 'mongoose';

export type RepositoryFilter<T> = Partial<Record<keyof T, unknown>> &
  Record<string, unknown>;

export abstract class BaseRepository<TDocument> {
  protected constructor(protected readonly model: Model<TDocument>) {}

  create(data: Partial<TDocument>): Promise<TDocument> {
    return this.model.create(data);
  }

  findById(
    id: string,
    projection?: ProjectionType<TDocument>,
    options?: QueryOptions<TDocument>,
  ): Promise<TDocument | null> {
    return this.model.findById(id, projection, options).exec();
  }

  findOne(
    filter: RepositoryFilter<TDocument>,
    projection?: ProjectionType<TDocument>,
    options?: QueryOptions<TDocument>,
  ): Promise<TDocument | null> {
    return this.model.findOne(filter, projection, options).exec();
  }

  findMany(
    filter: RepositoryFilter<TDocument> = {},
    projection?: ProjectionType<TDocument>,
    options?: QueryOptions<TDocument>,
  ): Promise<TDocument[]> {
    return this.model.find(filter, projection, options).exec();
  }

  updateOne(
    filter: RepositoryFilter<TDocument>,
    update: UpdateQuery<TDocument>,
    options: QueryOptions<TDocument> = {},
  ): Promise<TDocument | null> {
    return this.model
      .findOneAndUpdate(filter, update, { ...options, new: true })
      .exec();
  }

  deleteOne(filter: RepositoryFilter<TDocument>): Promise<TDocument | null> {
    return this.model.findOneAndDelete(filter).exec();
  }

  count(filter: RepositoryFilter<TDocument> = {}): Promise<number> {
    return this.model.countDocuments(filter).exec();
  }

  async exists(filter: RepositoryFilter<TDocument>): Promise<boolean> {
    return (await this.model.exists(filter)) !== null;
  }
}
