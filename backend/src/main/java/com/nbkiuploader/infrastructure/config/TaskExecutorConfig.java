package com.nbkiuploader.infrastructure.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

import java.util.concurrent.Executor;

/**
 * Общий пул потоков для фоновой отправки НБКИ/AF, параллельного опроса тикетов на нескольких
 * площадках и (в AfWatchScheduler) периодической проверки ВСЕХ ожидающих документов разом —
 * при пачке в сотни документов именно эта последняя нагрузка требует запаса по очереди, иначе
 * задачи начнут отклоняться (RejectedExecutionException) вместо ожидания своей очереди.
 */
@Configuration
public class TaskExecutorConfig {

    @Bean
    public Executor nbkiTaskExecutor() {
        ThreadPoolTaskExecutor executor = new ThreadPoolTaskExecutor();
        executor.setCorePoolSize(8);
        executor.setMaxPoolSize(16);
        executor.setQueueCapacity(500);
        executor.setThreadNamePrefix("nbki-");
        executor.initialize();
        return executor;
    }
}
