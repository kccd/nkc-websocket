import {GetRedisConfigs} from '@/modules/configs';
import {
  ConnectionOptions,
  Job,
  JobsOptions,
  Queue,
  QueueEvents,
  Worker,
  WorkerOptions,
} from 'bullmq';

export function getBullConnectionOptions(): ConnectionOptions {
  const {host, port, username, passwd, dbNumber} = GetRedisConfigs();
  const options: ConnectionOptions = {
    host,
    port,
    db: dbNumber,
    maxRetriesPerRequest: null,
  };
  if (username) {
    options.username = username;
  }
  if (passwd) {
    options.password = passwd;
  }
  return options;
}

export function getPrefixedQueueName(name: string): string {
  const {namespace} = GetRedisConfigs();
  return `${namespace}#${name}`;
}

export function createBullQueue<DataType, ResultType = void>(
  name: string,
  defaultJobOptions?: JobsOptions,
): Queue<DataType, ResultType, string> {
  return new Queue<DataType, ResultType, string>(getPrefixedQueueName(name), {
    connection: getBullConnectionOptions(),
    ...(defaultJobOptions ? {defaultJobOptions} : {}),
  });
}

export function createBullQueueEvents(name: string): QueueEvents {
  return new QueueEvents(getPrefixedQueueName(name), {
    connection: getBullConnectionOptions(),
  });
}

export function createBullWorker<DataType, ResultType = void>(
  name: string,
  processor: (job: Job<DataType, ResultType, string>) => Promise<ResultType>,
  options?: Omit<WorkerOptions, 'connection'>,
): Worker<DataType, ResultType, string> {
  return new Worker<DataType, ResultType, string>(
    getPrefixedQueueName(name),
    processor,
    {
      connection: getBullConnectionOptions(),
      ...options,
    },
  );
}
