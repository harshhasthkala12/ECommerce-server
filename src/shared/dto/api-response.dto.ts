import { ApiResponse } from '../interfaces/api-response.interface';

export class ApiResponseDto<T> implements ApiResponse<T> {
  success: boolean;
  timestamp: string;
  data: T;

  constructor(data: T, success = true) {
    this.success = success;
    this.timestamp = new Date().toISOString();
    this.data = data;
  }
}
