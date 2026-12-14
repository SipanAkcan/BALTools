const TOOLS = [
  {
    href: '#/kayis',
    title: 'Kayış hesabı',
    text: 'HTD5 kasnaklar arasındaki merkez mesafesinden kayış boyunu, kayıştan merkez mesafesini bulun. Hangi kayışı alacağınızı da söyler.',
    state: 'Hazır',
  },
  {
    href: '#/studyo',
    title: 'Stüdyo',
    text: 'STL, STEP ve DXF dosyalarını tarayıcıda açın, döndürün, iki nokta arasını ve delik çaplarını ölçün. Dosyalarınız bilgisayarınızdan çıkmaz.',
    state: 'Hazır',
  },
  {
    href: '#/cam',
    title: 'CAM',
    text: 'DXF çiziminden delik, iç ve dış kontur işlemlerini seçin, takım yolunu izleyin, SMC4 için G-code indirin.',
    state: 'Hazır',
  },
];

export default function Home() {
  return (
    <div className="page home">
      <section className="hero">
        <svg className="wordmark" viewBox="0 0 900 190" role="img" aria-label="BALTools">
          <text x="4" y="160" className="wordmark-cut">
            BALTools
          </text>
          <text x="4" y="160" className="wordmark-fill">
            BALTools
          </text>
        </svg>
        <p className="hero-lede">
          FRC takımları için atölye araçları. Kayışı hesaplayın, parçayı açıp ölçün, CNC'ye hazırlayın.
        </p>
      </section>

      <ul className="tool-rack">
        {TOOLS.map((t) => (
          <li key={t.href}>
            <a href={t.href} className={t.state === 'Yakında' ? 'is-soon' : undefined}>
              <h2>{t.title}</h2>
              <p>{t.text}</p>
              <span className="tool-state">{t.state}</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
