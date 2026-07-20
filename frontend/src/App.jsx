import { useState } from 'react';
import { Container, Box, Typography, Tabs, Tab } from '@mui/material';
import SettingsIcon from '@mui/icons-material/Settings';
import MainPage from './components/MainPage';
import FraudPage from './components/FraudPage';
import AfHistoryPage from './components/AfHistoryPage';
import NbkiSettingsPage from './components/NbkiSettingsPage';

export default function App() {
  const [currentPage, setCurrentPage] = useState('main');

  return (
    <Box
      sx={{
        minHeight: '100vh',
        background: 'linear-gradient(160deg, #fff5f5 0%, #ffe0e0 45%, #fff0f0 100%)',
      }}
    >
      <Box
        sx={{
          background: 'linear-gradient(135deg, #c41c1c 0%, #a01515 100%)',
          color: 'white',
          py: 4,
          boxShadow: '0 4px 24px rgba(196,28,28,0.25)',
        }}
      >
        <Container maxWidth="md">
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', mb: 2 }}>
            <Typography variant="h4" sx={{ color: 'white', fontWeight: 700 }}>
              ОТПРАВКА В НБКИ
            </Typography>
            <Box
              component="img"
              src="/logo.png"
              alt="Венец Банк"
              sx={{ height: 50, objectFit: 'contain' }}
            />
          </Box>
          <Typography variant="body1" align="center" sx={{ opacity: 0.92, maxWidth: 560, mx: 'auto' }}>
            Отправка XML, отправка информации о мошенничестве, история AF и настройки — всё
            в одном окне.
          </Typography>
        </Container>
      </Box>

      <Box
        sx={{
          background: 'white',
          mb: 3,
          boxShadow: '0 2px 8px rgba(15,20,25,0.06)',
        }}
      >
        <Container maxWidth="md">
          <Tabs
            value={currentPage}
            onChange={(_, value) => setCurrentPage(value)}
            centered
            textColor="primary"
            indicatorColor="primary"
          >
            <Tab value="main" label="ОТПРАВКА В НБКИ" />
            <Tab value="fraud" label="Отправка информации о мошенничестве" />
            <Tab value="af-history" label="История AF" />
            <Tab
              value="nbki-settings"
              label="Настройки НБКИ"
              icon={
                <SettingsIcon
                  className="settings-gear"
                  fontSize="small"
                  sx={{ transition: 'transform 0.4s ease' }}
                />
              }
              iconPosition="start"
              sx={{ '&:hover .settings-gear': { transform: 'rotate(90deg)' } }}
            />
          </Tabs>
        </Container>
      </Box>

      <Container maxWidth="md" sx={{ pb: 4 }}>
        <Box sx={{ display: currentPage === 'main' ? 'block' : 'none' }}>
          <MainPage active={currentPage === 'main'} />
        </Box>
        <Box sx={{ display: currentPage === 'fraud' ? 'block' : 'none' }}>
          <FraudPage active={currentPage === 'fraud'} />
        </Box>
        <Box sx={{ display: currentPage === 'af-history' ? 'block' : 'none' }}>
          <AfHistoryPage />
        </Box>
        <Box sx={{ display: currentPage === 'nbki-settings' ? 'block' : 'none' }}>
          <NbkiSettingsPage />
        </Box>
      </Container>
    </Box>
  );
}
