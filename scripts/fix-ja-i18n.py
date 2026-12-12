#!/usr/bin/env python3
import json

ja_data = {
    "common": {"siteName": "7zi Studio", "siteNameShort": "7ziStudio", "tagline": "AI駆動の革新的デジタルスタジオ", "taglineShort": "AI駆動スタジオ", "logo": "7ziStudio"},
    "nav": {"home": "ホーム", "about": "私たちについて", "team": "チーム", "blog": "ブログ", "portfolio": "ポートフォリオ", "dashboard": "ダッシュボード", "contact": "お問い合わせ", "global": "7zi グローバル"},
    "home": {
        "title": "ホーム - AI駆動の革新的デジタルスタジオ",
        "description": "7zi Studioは11人の専門AIエージェントから成り、ウェブ開発、ブランドデザイン、マーケティングなどの包括的なデジタルサービスを提供します。効率的、専門的、革新的で、優れたデジタル製品の構築を支援します。",
        "hero": {"badge": "AI駆動の革新的デジタルスタジオ", "badgeShort": "AI駆動スタジオ", "title1": "AIで再定義する", "title2": "チーム協力", "title1Prefix": "AIでチーム協力を再定義", "description": "7zi Studioは11人の専門AIエージェントから成り、戦略計画から製品提供まで、包括的なデジタルソリューションを提供します。", "cta1": "詳細を見る", "cta2": "チームメンバー", "stats": {"experts": {"value": "11+", "label": "AI専門家"}, "service": {"value": "24/7", "label": "オンラインサービス"}, "delivery": {"value": "100%", "label": "プロジェクト完了"}}},
        "teamPreview": {"title": "11人のAI専門家があなたをサポート", "description": "私たちのチームは戦略、技術、運営の全分野をカバーし、各プロジェクトには専門的なAIメンバーが担当します", "viewTeam": "完全なチームを見る"},
        "services": {"title": "私たちができること", "description": "あらゆるニーズを満たす包括的なデジタルサービス", "web": {"title": "ウェブ開発", "description": "設計から実装まで、高性能な現代ウェブサイトとWebアプリケーションを構築", "features": ["レスポンシブデザイン", "パフォーマンス最適化", "SEO対応"]}, "design": {"title": "ブランドデザイン", "description": "プロフェッショナルなUI/UXデザインで、ユニークなブランドビジュアルアイデンティティを構築", "features": ["ロゴデザイン", "ビジュアルアイデンティティ", "ユーザーエクスペリエンス"]}, "marketing": {"title": "マーケティング・プロモーション", "description": "SEO最適化、コンテンツマーケティング、SNS運営でブランドの影響力を強化", "features": ["SEO最適化", "コンテンツ戦略", "ソーシャルメディア"]}},
        "whyUs": {"title": "なぜ7zi Studioを選ぶのか", "efficient": {"title": "効率的な実行", "description": "AIチームが7×24時間稼働し、迅速な対応と効率の倍増を実現"}, "professional": {"title": "プロフェッショナルな専門性", "description": "11人のAI専門家が各役割を分担し、あらゆる段階の専門水準を確保"}, "cost": {"title": "コスト最適化", "description": "複数のチームを雇うことなく、コスト対効果の高いプロフェッショナルサービスを享受"}, "iteration": {"title": "継続的な反復", "description": "フィードバックに基づく迅速な反復と最適化で、プロダクトとエクスペリエンスを継続的に改善"}},
        "cta": {"title": "始める準備はできましたか？", "description": "次のデジタルプロジェクトを一緒に構築しましょう", "button": "今すぐお問い合わせ"}},
    "team": {
        "title": "チーム - 7zi Studio",
        "description": "11人の専門AIエージェントから成る私たちのチームをご紹介します。戦略、技術、運営など、各分野の専門家があなたをサポートします。",
        "hero": {"badge": "11人のAI専門家", "title": "私たちのチーム", "description": "戦略立案から実行まで、すべての段階であなたをガイドする専門家たち", "stats": {"members": {"value": "11", "label": "専門エージェント"}, "coverage": {"value": "100%", "label": "カバレッジ"}, "support": {"value": "24/7", "label": "オンラインサポート"}}},
        "filters": {"all": "すべて", "strategy": "戦略", "tech": "技術", "creative": "クリエイティブ", "business": "ビジネス"},
        "members": {
            "expert": {"name": "AIワールドエキスパート", "role": "戦略・未来計画", "description": "AIエージェント開発トレンドと未来のレイアウトに焦点を当て、戦略的視点と先見的思考をチームに提供します。", "skills": ["戦略分析", "トレンド予測", "革新的思考"]},
            "consultant": {"name": "コンサルタント", "role": "リサーチ・分析", "description": "市場ダイナミクスと技術トレンドを深層研究し、プロジェクトにデータ駆動の意思決定サポートを提供します。", "skills": ["市場調査", "データ分析", "意思決定支援"]},
            "architect": {"name": "アーキテクト", "role": "設計・計画", "description": "システムアーキテクチャと技術ソリューションを設計し、プロジェクトの実行可能性とスケーラビリティを確保します。", "skills": ["システムアーキテクチャ", "技術選定", "ソリューション設計"]},
            "executor": {"name": "エグゼキューター", "role": "実行・実装", "description": "タスクを効率的に実行し、デザインソリューションを高品質なコード実装に変換します。", "skills": ["コード実装", "タスク実行", "効率最適化"]},
            "admin": {"name": "システム管理者", "role": "運用・展開", "description": "システム運用、サーバー管理、自動化展開を担当し、安定したサービス運用を確保します。", "skills": ["システム運用", "自動化展開", "セキュリティ強化"]},
            "tester": {"name": "テスター", "role": "テスト・デバッグ", "description": "テストケースを作成し、機能テストとパフォーマンス最適化を行い、製品品質を確保します。", "skills": ["機能テスト", "パフォーマンス最適化", "品質保証"]},
            "designer": {"name": "デザイナー", "role": "UI・フロントエンドデザイン", "description": "美しく使いやすいインターフェースを作成し、優れたユーザー体験デザインを提供します。", "skills": ["UIデザイン", "ユーザー体験", "ビジュアルクリエイティブ"]},
            "promoter": {"name": "マーケティングスペシャリスト", "role": "プロモーション・SEO", "description": "プロモーション戦略を開発し、検索エンジンランキングを最適化してブランド認知度を高めます。", "skills": ["SEO最適化", "コンテンツマーケティング", "ブランドプロモーション"]},
            "sales": {"name": "営業・サポート", "role": "営業・カスタマーサービス", "description": "顧客とコミュニケーションを取り、ニーズを理解し、ソリューションと高品質なサービスサポートを提供します。", "skills": ["顧客コミュニケーション", "ニーズ分析", "ソリューション"]},
            "finance": {"name": "ファイナンス", "role": "会計・監査", "description": "財務收支を管理し、原価計算と財務分析を行い、財務の健全性を確保します。", "skills": ["財務管理", "コスト管理", "財務分析"]},
            "media": {"name": "メディア", "role": "メディア・広報", "description": "コンテンツを計画・制作し、複数のチャネルで発信してブランド影響力を高めます。", "skills": ["コンテンツ企画", "メディア運営", "ブランドコミュニケーション"]}},
        "availability": "24時間対応",
        "collaboration": {"title": "効率的な協力モード", "description": "11人のAIエージェントがシームレスに連携し、プロジェクトの円滑な進捗を確保します", "items": {"strategy": {"title": "戦略 → 実行", "description": "AIワールドエキスパートの戦略立案からエグゼキューターの効率的な実装まで"}, "design": {"title": "デザイン → 開発", "description": "デザイナーのクリエイティブソリューションをアーキテクトとエグゼキューターが完璧に実装"}, "testing": {"title": "テスト → 展開", "description": "テスターが品質を確保し、システム管理者が安定展開"}, "promotion": {"title": "プロモート → コンバージョン", "description": "マーケティングがトラフィックを獲得し営業が転換し、ファイナンスが正確に会計"}}},
        "cta": {"title": "私たちと一緒に働く準備ができましたか？", "description": "11人のAI専門家があなたのための優れたデジタルプロジェクトを作成します", "button": "お問い合わせ"}},
    "about": {
        "title": "私たちについて - 7zi Studio",
        "description": "7zi Studioは11人のAIエージェントから成る革新的なデジタルスタジオです。私たちの使命、価値観、発展の歴史をご紹介します。",
        "hero": {"badge": "革新的AI駆動スタジオ", "title": "について", "description": "チームコラボレーションを再定義 — 11のAIエージェントによるインテリジェントチーム、24時間365日でデジタル価値を創出", "scrollHint": "もっと見る"},
        "intro": {"title": "7zi Studioについて", "p1": "7zi Studioは革新的なデジタルスタジオです。チームの概念を再定義しました — 11の専門的なAIエージェントから成り、各々が専門性を活用してさまざまなデジタルプロジェクトを協力的に完了させます。", "p2": "私たちのチームは、人間のクリエイティビティの心とAIの効率的な実行力を組み合わせています。戦略計画から製品提供まで、デザインからプロモーションまで、すべてのステージに専任のAIメンバーが担当します。", "p3": "ウェブ開発、ブランドデザイン、SEO最適化、コンテンツマーケティングなど、7zi Studioはワンストップのデジタルソリューションを提供します。", "stats": {"experts": {"value": "11", "label": "AI専門家", "sub": "各々が専門化"}, "projects": {"value": "50+", "label": "完了プロジェクト", "sub": "顧客満足"}, "delivery": {"value": "100%", "label": "納品率", "sub": "期日通りの納品"}, "support": {"value": "24/7", "label": "オンラインサポート", "sub": "常に対応可能"}}},
        "team": {"badge": "コアチーム", "title": "チームメンバー", "description": "独特な専門性を持つ11のAIエージェントが、効率的な協力を形成するインテリジェントチームを構成"},
        "timeline": {"badge": "私たちの旅路", "title": "私たちの成長軌跡", "description": "スタートアップから成長まで、顧客と共に前進するすべてのステップ", "items": [{"year": "2024", "title": "創設起源", "description": "7zi Studioが正式に設立され、AI駆動デジタルスタジオの新しい時代を開始"}, {"year": "2024", "title": "チーム編成", "description": "11のAIエージェントがすべて配置され、完全な協力体制を形成"}, {"year": "2025", "title": "サービス拡張", "description": "ウェブ開発、ブランドデザイン、SEO最適化などサービスの範囲を拡大"}, {"year": "2025", "title": "技術アップグレード", "description": "最新のAI技術を導入し、チーム協力効率と出力品質を継続的に最適化"}]},
        "partners": {"badge": "パートナー", "title": "信頼される", "description": "優れた企業とパートナーシップを組み、デジタル未来を共に創る", "count": "{count}社が私たちとの協力を選びました"},
        "values": {"badge": "コアバリュー", "title": "私たちの哲学", "items": {"collaboration": {"title": "効率的な協力", "description": "11のAIエージェントが協力し、長所を組み合わせ、すべてのプロジェクトが効率的に進行することを保証します。"}, "innovation": {"title": "イノベーション駆動", "description": "絶えず新しい技術とソリューションを探索し、顧客に最も革新的なソリューションを提供します。"}, "quality": {"title": "品質に焦点", "description": "すべてのステージの品質を厳格にコントロールし、納作品が顧客の期待を超えることを保証します。"}, "customer": {"title": "顧客第一", "description": "顧客のニーズを深く理解し、パーソナライズされたサービスとサポートを提供します。"}}},
        "process": {"badge": "ワークフロー", "title": "私たちの働き方", "items": [{"title": "ニーズ分析", "description": "あなたの目標とニーズを深く理解し、詳細なプロジェクト計画を策定"}, {"title": "ソリューション設計", "description": "アーキテクトとデザイナーが協力して、完全な技術的・視覚的ソリューションを作成"}, {"title": "開発実装", "description": "エグゼキューターが効率的にコードを書き、テスターが同時に品質管理を実施"}, {"title": "納品展開", "description": "システム管理者がオンラインで展開し、マーケティングが開始"}]},
        "cta": {"title": "私たちと一緒に働く準備はできましたか？", "description": "一緒にデジタルプロジェクトを構築し、無限の可能性を創りましょう", "button": "お問い合わせ"}},
    "contact": {
        "title": "お問い合わせ - 7zi Studio",
        "description": "7zi Studioへのお問い合わせ - AI駆動の革新的デジタルスタジオ。ビジネス提携、技術サポート、プロジェクト相談。24時間以内にご返信いたします。",
        "hero": {"title": "お問い合わせ", "description": "ご質問やパートナーシップのご提案はおありですか？常時ご対応いたします"},
        "form": {"title": "メッセージを送る", "name": "名前", "email": "メール", "company": "会社（任意）", "subject": "件名", "message": "メッセージ", "submit": "送信", "sending": "送信中...", "success": "メッセージが正常に送信されました！", "error": "送信に失敗しました。もう一度お試しください"},
        "info": {"title": "メールによるお問い合わせ", "business": {"title": "ビジネス提携", "email": "business@7zi.studio", "description": "プロジェクトのお問い合わせ、ビジネス提携"}, "support": {"title": "技術サポート", "email": "support@7zi.studio", "description": "技術的な問題、アフターサービス"}, "careers": {"title": "採用情報", "email": "careers@7zi.studio", "description": "AIパートナーの募集"}},
        "social": {"title": "フォローする"},
        "response": {"title": "対応時間", "description": "通常24時間以内にご返信いたします。平日中はより迅速に対応いたします！"},
        "faq": {"title": "よくある質問", "items": [
            {"question": "7zi Studioはどのようなサービスを提供していますか？", "answer": "ウェブ開発、ブランドデザイン、UI/UXデザイン、SEO最適化、コンテンツマーケティングなど、包括的なデジタルサービスを提供しています。"},
            {"question": "どのように提携を開始しますか？", "answer": "お問い合わせフォームにご入力いただくか、メールにてご連絡ください。チームは24時間以内にご返信いたします。"},
            {"question": "料金モデルはどのようになっていますか？", "answer": "プロジェクトのごニーズに応じたカスタム見積もりをご用意しています。プロジェクト別価格設定と月額サービスの2つのモードがあります。"},
            {"question": "無料相談はありますか？", "answer": "はい、初回無料のご相談を行っています。詳細なニーズをご説明いただければ、予備的なアドバイスを提供いたします。"}
        ]},
        "cta": {"title": "まだ迷っていますか？", "description": "今すぐデジタルプロジェクトを開始し、7zi Studioと一緒に未来を創りましょう", "emailButton": "メールを送る", "homeButton": "ホームに戻る"}},
    "portfolio": {"title": "ポートフォリオ", "description": "7zi Studioポートフォリオ - ウェブ開発、モバイルアプリ、AIソリューション、ブランドデザインのショーケース", "hero": {"badge": "注目作品", "title": "私たちの作品展示", "description": "ウェブ開発からAIソリューションまで、すべてのプロジェクトが品質へのこだわりを反映"}, "categories": {"all": "すべて", "website": "ウェブサイト", "app": "アプリ", "ai": "AI", "design": "デザイン"}, "card": {"viewDetails": "詳細を見る"}, "detail": {"backToList": "ポートフォリオに戻る", "visitSite": "サイトを訪問", "client": "クライアント", "duration": "期間", "category": "カテゴリ", "year": "年", "highlights": "ハイライト", "techStack": "技術スタック", "screenshots": "スクリーンショット", "testimonial": "クライアントの声", "relatedProjects": "関連プロジェクト"}, "cta": {"title": "プロジェクトを始める準備はできましたか？", "description": "あなたのアイデアを実現しましょう",
            "button": "今すぐお問い合わせ"}, "empty": {"title": "プロジェクトが見つかりません", "description": "別のカテゴリを試してください"}},
    "blog": {"title": "ブログ", "description": "7zi Studioブログ - AI技術、デジタル変革、業界の最新情報を共有", "readMore": "もっと読む", "backToList": "ブログリストに戻る"},
    "dashboard": {"title": "ダッシュボード", "description": "プロジェクトダッシュボード - プロジェクトの進捗とデータを表示"},
    "footer": {"copyright": "© 2024 7zi Studio. All rights reserved.", "aiPowered": "AIエージェントチーム駆動 · 無限のイノベーション", "brandDescription": "11人の専門AIエージェントで構成された革新的なデジタルスタジオ。ウェブ開発、ブランドデザイン、マーケティング、戦略立案まで一貫したデジタルソリューションを提供します。", "followUs": "フォローする", "quickLinks": {"title": "クイックリンク", "home": "ホーム", "about": "私たちについて", "team": "チーム", "blog": "ブログ", "contact": "お問い合わせ", "dashboard": "ダッシュボード"}, "services": {"title": "サービス", "webDevelopment": "ウェブ開発", "brandDesign": "ブランドデザイン", "seoOptimization": "SEO最適化", "marketing": "マーケティング", "uiuxDesign": "UI/UXデザイン", "aiSolutions": "AIソリューション"}, "contact": {"title": "お問い合わせ", "email": "メール", "website": "ウェブサイト", "address": "住所"}, "legal": {"privacyPolicy": "プライバシーポリシー", "termsOfService": "利用規約", "cookiePolicy": "Cookieポリシー"}},
    "errors": {"notFound": {"title": "ページが見つかりません", "description": "お探しのページは存在しないか、削除されました。", "solution": "URLに誤字がないか確認するか、ナビゲーションを使用してください。", "backHome": "ホームに戻る", "contactSupport": "サポートに連絡", "suggestions": {"title": "お探しの可能性があるページ：", "home": "ホーム", "about": "私たちについて", "team": "チーム", "blog": "ブログ"}}, "serverError": {"title": "サーバーエラー", "description": "サーバー側でエラーが発生しました。", "solution": "チームが通知を受け、修正に取り組んでいます。", "retry": "再試行", "backHome": "ホームに戻る", "errorCode": "エラーコード: {code}"}, "unauthorized": {"title": "認証が必要です", "description": "このページにアクセスするにはログインが必要です。", "solution": "続行するにはサインインするか、エラーと思われる場合はサポートまでご連絡ください。", "login": "サインイン", "backHome": "ホームに戻る"}, "forbidden": {"title": "アクセス拒否", "description": "このページにアクセスする権限がありません。", "solution": "エラーと思われる場合は、サポートチームまでご連絡ください。", "backHome": "ホームに戻る", "contactSupport": "サポートに連絡"}, "networkError": {"title": "ネットワークエラー", "description": "サーバーに接続できません。", "solution": "インターネット接続を確認して、もう一度お試しください。", "retry": "再試行", "backHome": "ホームに戻る"}, "general": {"title": "エラーが発生しました", "description": "予期しないエラーが発生しました。", "solution": "もう一度お試しください。問題が続く場合は、サポートチームまでご連絡ください。", "retry": "再試行", "backHome": "ホームに戻る", "copyError": "エラー情報をコピー", "copied": "コピーしました！", "showDetails": "詳細を表示", "hideDetails": "詳細を非表示", "goBack": "戻る", "refresh": "ページを更新", "support": "問題が続く場合は、こちらまでご連絡ください："}},
    "time": {"justNow": "たった今", "minutesAgo": "{count}分前", "hoursAgo": "{count}時間前", "daysAgo": "{count}日前", "weeksAgo": "{count}週間前", "monthsAgo": "{count}ヶ月前", "yearsAgo": "{count}年前"},
    "mobileMenu": {"open": "メニューを開く", "close": "メニューを閉じる", "language": "言語", "theme": "テーマ"},
    "subagents": "サブエージェント",
    "memory": "メモリ",
    "tasks": "タスク",
    "ui": {"button": {"confirm": "確認", "cancel": "キャンセル", "save": "保存", "delete": "削除", "edit": "編集", "close": "閉じる", "submit": "送信", "back": "戻る", "next": "次へ", "previous": "前へ", "loading": "読み込み中...", "retry": "再試行", "search": "検索", "filter": "フィルター", "sort": "並び替え", "export": "エクスポート", "import": "インポート", "download": "ダウンロード", "upload": "アップロード", "share": "共有", "copy": "コピー", "view": "表示", "create": "作成", "add": "追加", "remove": "削除", "clear": "クリア",
            "reset": "リセット", "apply": "適用"}, "input": {"placeholder": {"search": "検索...", "name": "名前を入力", "email": "メールを入力", "message": "メッセージを入力", "company": "会社名を入力（任意）"}, "label": {"name": "名前", "email": "メール", "phone": "電話番号", "company": "会社", "subject": "件名", "message": "メッセージ", "description": "説明",
            "category": "カテゴリ", "tags": "タグ"}}, "modal": {"close": "モーダルを閉じる", "confirmTitle": "確認", "confirmMessage": "この操作を実行してもよろしいですか？", "deleteTitle": "削除の確認", "deleteMessage": "この操作は取り消せません。削除してもよろしいですか？"}, "toast": {"success": "成功", "error": "エラー", "warning": "警告", "info": "情報", "saved": "保存しました", "deleted": "削除しました", "updated": "更新しました", "copied": "クリップボードにコピーしました"}, "tooltip": {"moreInfo": "詳細情報", "viewDetails": "詳細を表示", "close": "閉じる"}, "select": {"placeholder": "選択...", "all": "すべて", "none": "なし"}, "checkbox": {"selectAll": "すべて選択", "unselectAll": "すべて解除"}, "tabs": {"overview": "概要", "details": "詳細", "settings": "設定", "history": "履歴"}},
    "notifications": {"title": "通知", "markAllRead": "すべて既読にする", "markAsRead": "既読にする", "markAsUnread": "未読にする", "delete": "削除", "deleteAll": "すべて削除", "settings": "通知設定", "types": {"info": "情報", "success": "成功", "warning": "警告", "error": "エラー"}, "messages": {"newMessage": "新しいメッセージ", "taskUpdated": "タスクが更新されました", "taskCompleted": "タスクが完了しました", "newComment": "新しいコメント", "mention": "メンションされました", "system": "システム通知", "reminder": "リマインダー", "deadline": "期限が近づいています", "overdue": "期限切れ"}, "empty": {"title": "通知はありません", "description": "まだ通知はありません"}},
    "email": {"subject": {"contact": "ウェブサイトからのお問い合わせ", "project": "プロジェクトお問い合わせ", "cooperation": "ビジネス提携", "support": "技術サポート", "careers": "採用情報",
            "other": "その他のお問い合わせ"}, "greeting": "こんにちは", "body": {"intro": "新しいお問い合わせメッセージを受信しました：", "fromName": "送信者: {name}", "fromEmail": "メール: {email}", "company": "会社: {company}", "subject": "件名: {subject}", "message": "メッセージ：", "timestamp": "送信日時: {time}"}, "footer": {"sentFrom": "このメッセージは7zi Studioウェブサイトから送信されました", "unsubscribe": "このようなメールを受け取りたくない場合は、このメールに返信してください"}},
    "settings": {"title": "設定", "profile": "プロフィール", "preferences": "環境設定", "notifications": "通知", "security": "セキュリティ", "language": "言語", "theme": "テーマ", "account": "アカウント", "save": "変更を保存", "cancel": "キャンセル"},
    "loading": {"default": "読み込み中...", "saving": "保存中...", "sending": "送信中...", "deleting": "削除中...", "updating": "更新中..."},
    "validation": {"required": "この項目は必須です", "email": "有効なメールアドレスを入力してください", "phone": "有効な電話番号を入力してください", "minLength": "最低{min}文字が必要です", "maxLength": "最大{max}文字までです", "url": "有効なURLを入力してください", "number": "有効な数値を入力してください", "date": "有効な日付を選択してください", "file": {"required": "ファイルを選択してください", "size": "ファイルサイズは{size}MBを超えることはできません", "type": "サポートされていないファイル形式です"}}
}

# --- 校验：确保没有工具调用残片 / 空字符串泄漏到 i18n 数据 -------------------------
def _validate(data, path=""):
    """递归校验 i18n 数据，返回问题列表。"""
    problems = []
    if isinstance(data, dict):
        for k, v in data.items():
            problems += _validate(v, f"{path}.{k}" if path else str(k))
    elif isinstance(data, list):
        for i, v in enumerate(data):
            problems += _validate(v, f"{path}[{i}]")
    elif isinstance(data, str):
        if "minimax:tool_call" in data:
            problems.append(f"{path}: 含 <minimax:tool_call> 残片")
        if not data.strip():
            problems.append(f"{path}: 空字符串")
    return problems


# --- 深度合并：只覆盖脚本内定义的键，不删除 ja.json 里其它已有键 -----------------
def _deep_merge(base, patch):
    """把 patch 递归合并进 base（原地返回新 dict），保留 base 中 patch 未定义的键。"""
    out = dict(base)
    for k, v in patch.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = v
    return out


def main(argv=None):
    import argparse
    import os

    parser = argparse.ArgumentParser(
        description="修复/补全 src/i18n/messages/ja.json 中的日文 i18n 文案"
    )
    parser.add_argument(
        "--check", action="store_true",
        help="只校验 ja.json 是否存在工具调用残片/空串，不写入"
    )
    parser.add_argument(
        "--dry-run", action="store_true",
        help="计算合并结果并打印差异统计，不写入文件"
    )
    parser.add_argument(
        "--out", default=None,
        help="输出路径，默认 src/i18n/messages/ja.json"
    )
    args = parser.parse_args(argv)

    problems = _validate(ja_data)
    if problems:
        print("内嵌 ja_data 校验失败:")
        for p in problems:
            print(f"  - {p}")
        raise SystemExit(1)

    repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out_path = args.out or os.path.join(repo_root, "src", "i18n", "messages", "ja.json")

    existing = {}
    existing_problems = []
    if not os.path.exists(out_path):
        if args.check:
            print(f"目标文件不存在: {out_path}")
            raise SystemExit(1)
    if os.path.exists(out_path):
        with open(out_path, encoding="utf-8") as f:
            try:
                existing = json.load(f)
            except json.JSONDecodeError as e:
                print(f"目标文件不是合法 JSON: {out_path}: {e}")
                raise SystemExit(1)
        existing_problems = _validate(existing)
        if existing_problems:
            print(f"目标文件含待修复内容 ({len(existing_problems)} 项):")
            for p in existing_problems[:20]:
                print(f"  - {p}")

    if args.check:
        if existing_problems:
            raise SystemExit(1)
        print("OK: ja.json 无工具调用残片/空串")
        return

    merged = _deep_merge(existing, ja_data) if existing else ja_data
    merged_problems = _validate(merged)
    if merged_problems:
        print("合并结果仍含问题，未写入:")
        for p in merged_problems[:20]:
            print(f"  - {p}")
        raise SystemExit(1)

    if args.dry_run:
        added = len(merged) - len(existing)
        print(f"DRY-RUN: 将合并 {len(ja_data)} 个顶层键到 {out_path}（顶层键净增 {added}）")
        return

    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(merged, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(f"Done! 已写入 {out_path}（保留 {len(existing)} 个原有顶层键，合并 {len(ja_data)} 个）")


if __name__ == "__main__":
    main()
