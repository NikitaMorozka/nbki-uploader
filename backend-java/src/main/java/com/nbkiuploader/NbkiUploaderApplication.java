package com.nbkiuploader;

import com.nbkiuploader.infrastructure.config.AppProperties;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;

@SpringBootApplication
@EnableConfigurationProperties(AppProperties.class)
public class NbkiUploaderApplication {
    public static void main(String[] args) {
        SpringApplication.run(NbkiUploaderApplication.class, args);
    }
}
