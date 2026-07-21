package com.nbkiuploader.infrastructure.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

import java.util.concurrent.Executor;

/** Пул потоков для фоновой отправки НБКИ и параллельного опроса тикетов на нескольких площадках. */
@Configuration
public class TaskExecutorConfig {

    @Bean
    public Executor nbkiTaskExecutor() {
        ThreadPoolTaskExecutor executor = new ThreadPoolTaskExecutor();
        executor.setCorePoolSize(4);
        executor.setMaxPoolSize(8);
        executor.setQueueCapacity(50);
        executor.setThreadNamePrefix("nbki-");
        executor.initialize();
        return executor;
    }
}
