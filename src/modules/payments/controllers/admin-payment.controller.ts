import { Controller } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

/** Reserved internal dashboard structure. Refunds are manual in PhonePe Dashboard. */
@ApiTags('Internal dashboard endpoints')
@Controller('admin/payments')
export class AdminPaymentController {}
